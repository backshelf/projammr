//! Adoption offers, adopting progress, rename proposals, and hub project mappings for [`Reducer`].

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use crate::snapshot::{
    AdoptOffer, AdoptProjectsState, Adopting, AdoptingSet, AdoptingState, HubProject,
    RenameProposal,
};

use super::{Reducer, name_of, stem_of};

impl Reducer {
    /// The hub projects an adopt offer may add its folder to, and the one chosen last, which stands only when it is
    /// still one of them. Nothing happens when the offer is for another folder by now.
    pub fn set_offer_projects(
        &mut self,
        folder: &Path,
        projects: Vec<HubProject>,
        last: Option<i64>,
    ) {
        let Some(offer) = self
            .snapshot
            .adopt_offer
            .as_mut()
            .filter(|offer| Path::new(&offer.folder) == folder)
        else {
            return;
        };
        offer.project_id = last.filter(|id| projects.iter().any(|project| project.id == *id));
        offer.projects = projects;
        offer.projects_state = AdoptProjectsState::Ready;
        offer.projects_error = None;
    }

    /// Records that fetching hub projects for `folder`'s adopt offer failed. Nothing happens when the offer is for
    /// another folder by now.
    pub fn set_offer_projects_failed(&mut self, folder: &Path, error: String) {
        let Some(offer) = self
            .snapshot
            .adopt_offer
            .as_mut()
            .filter(|offer| Path::new(&offer.folder) == folder)
        else {
            return;
        };
        offer.projects.clear();
        offer.project_id = None;
        offer.projects_state = AdoptProjectsState::Failed;
        offer.projects_error = Some(error);
    }

    /// Resets the active adopt offer's project list to `loading` ahead of a manual refresh, returning its folder.
    pub fn reset_offer_projects(&mut self) -> Option<PathBuf> {
        let offer = self.snapshot.adopt_offer.as_mut()?;
        offer.projects.clear();
        offer.project_id = None;
        offer.projects_state = AdoptProjectsState::Loading;
        offer.projects_error = None;
        Some(PathBuf::from(&offer.folder))
    }

    /// The hub project each hub repo is in, which gives the repo list its links to the web.
    pub fn set_repo_projects(&mut self, projects: BTreeMap<i64, i64>) {
        self.repo_projects = projects;
        self.derive();
    }

    /// Whether a repo is bound to a hub repo on this instance whose project is not known yet: a first push has bound
    /// it.
    pub fn needs_projects(&self) -> bool {
        let host = self.snapshot.auth.host.as_deref();
        self.hub_repos.values().any(|hub| {
            Some(hub.instance.as_str()) == host && !self.repo_projects.contains_key(&hub.repo_id)
        })
    }

    /// The adopt offer is answered (or its folder is tracked some other way).
    pub fn clear_adopt_offer(&mut self, folder: &Path) {
        if self
            .snapshot
            .adopt_offer
            .as_ref()
            .is_some_and(|offer| Path::new(&offer.folder) == folder)
        {
            self.snapshot.adopt_offer = None;
        }
    }

    /// Records or updates a detected set rename proposal awaiting confirmation.
    pub(super) fn rename_proposal(
        &mut self,
        repo: &Path,
        old_set_id: &str,
        old_file: &Path,
        new_file: &Path,
        confidence: f32,
    ) {
        let repo_str = repo.display().to_string();
        let new_file_str = new_file.display().to_string();
        // Round to two decimal places in f64 so JSON serialization round-trips without float drift.
        let rounded = (f64::from(confidence) * 100.0).round() / 100.0;
        let proposal = RenameProposal {
            repo: repo_str.clone(),
            old_set_id: old_set_id.to_string(),
            old_file: old_file.display().to_string(),
            new_file: new_file_str.clone(),
            old_name: stem_of(old_file),
            new_name: stem_of(new_file),
            confidence: rounded,
        };
        self.snapshot.rename_proposals.retain(|existing| {
            !(existing.repo == repo_str
                && (existing.old_set_id == old_set_id || existing.new_file == new_file_str))
        });
        self.snapshot.rename_proposals.push(proposal);
    }

    /// Removes a rename proposal once accepted or declined.
    pub fn clear_rename_proposal(&mut self, repo: &Path, old_set_id: &str, new_file: &Path) {
        let repo_str = repo.display().to_string();
        let new_file_str = new_file.display().to_string();
        self.snapshot.rename_proposals.retain(|existing| {
            !(existing.repo == repo_str
                && existing.old_set_id == old_set_id
                && existing.new_file == new_file_str)
        });
    }

    /// The adopt offer for a folder the producer chose to track, whichever of its sets is `set`.
    pub fn offer(&mut self, folder: &Path, set: &Path) {
        let facts = self.readout.folder(folder);
        self.snapshot.adopt_offer = Some(AdoptOffer {
            folder: folder.display().to_string(),
            set: set.display().to_string(),
            name: name_of(folder),
            set_count: facts.sets.len(),
            synced_by: facts.synced_by,
            projects: Vec::new(),
            project_id: None,
            projects_state: AdoptProjectsState::Loading,
            projects_error: None,
        });
    }

    /// The producer adopted `folder`, which the daemon tracks as `tracked`: its sets are listed as saving until each
    /// first save lands, and the list ends when every set has landed or [`Reducer::finish_adopting`] says the daemon
    /// is done with the folder.
    pub fn begin_adopting(&mut self, folder: &Path, tracked: PathBuf) {
        let sets: Vec<AdoptingSet> = self
            .readout
            .folder(folder)
            .sets
            .into_iter()
            .map(|name| AdoptingSet {
                name,
                state: AdoptingState::Saving,
            })
            .collect();
        self.adopting = Some(tracked);
        self.snapshot.adopting = Some(Adopting {
            folder: folder.display().to_string(),
            name: name_of(folder),
            set_count: sets.len(),
            sets,
        });
    }

    /// The daemon has recorded what it will of the folder tracked as `tracked`: the list of its sets goes, whichever
    /// have not landed (a set still being written is the watcher's, and records when it settles).
    pub fn finish_adopting(&mut self, tracked: &Path) {
        if self.adopting.as_deref() == Some(tracked) {
            self.adopting = None;
            self.snapshot.adopting = None;
        }
    }

    /// The first save of the set file `file` of an adopted repo landed.
    pub(super) fn adopt_saved(&mut self, repo: &Path, file: &str) {
        if self.adopting.as_deref() != Some(repo) {
            return;
        }
        let Some(adopting) = &mut self.snapshot.adopting else {
            return;
        };
        let name = stem_of(Path::new(file));
        let waiting = adopting
            .sets
            .iter()
            .position(|set| set.name == name && set.state == AdoptingState::Saving);
        match waiting {
            Some(at) => adopting.sets[at].state = AdoptingState::Saved,
            None if !adopting.sets.iter().any(|set| set.name == name) => {
                adopting.sets.push(AdoptingSet {
                    name,
                    state: AdoptingState::Saved,
                });
            }
            None => {}
        }
        let landed = adopting
            .sets
            .iter()
            .filter(|set| set.state == AdoptingState::Saved)
            .count();
        if landed >= adopting.set_count {
            self.adopting = None;
            self.snapshot.adopting = None;
        }
    }
}
