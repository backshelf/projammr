//! Repo row tracking, push-queue state, and merge/set reread helpers for [`Reducer`].

use std::path::{Path, PathBuf};

use dit_daemon::queue::PushEvent;

use crate::snapshot::{Connection, FailedBind, PushPhase, PushProgress, PushState, RepoRow};

use super::{Reducer, Wait, name_of};

impl Reducer {
    pub(super) fn tracked(&mut self, repo: &Path) {
        self.row(repo).unreachable = None;
        self.reread_repo(repo);
        self.clear_adopt_offer(repo);
        self.want(repo);
        self.reread_if_open(repo);
    }

    /// The repo's row, added first when it is new.
    pub(super) fn row(&mut self, repo: &Path) -> &mut RepoRow {
        let path = repo.display().to_string();
        let at = match self.snapshot.repos.iter().position(|row| row.path == path) {
            Some(at) => at,
            None => {
                self.snapshot.repos.push(RepoRow {
                    path,
                    name: name_of(repo),
                    unreachable: None,
                    busy: false,
                    last_commit: None,
                    last_active_at: None,
                    web_path: None,
                    bound: false,
                    failed_bind: None,
                });
                self.snapshot.repos.len() - 1
            }
        };
        &mut self.snapshot.repos[at]
    }

    /// Reads the repo's own facts (its newest commit and activity, the hub repo it is bound to) into its row.
    pub(super) fn reread_repo(&mut self, repo: &Path) {
        let facts = self.readout.repo(repo);
        self.repo_sets
            .insert(repo.to_path_buf(), facts.hub_sets.clone());
        let row = self.row(repo);
        row.last_commit = facts.last_commit;
        row.last_active_at = facts.last_active_at;
        match facts.hub {
            Some(hub) => self.hub_repos.insert(repo.to_path_buf(), hub),
            None => self.hub_repos.remove(repo),
        };
        self.reread_merge(repo);
    }

    pub(super) fn reread_merge(&mut self, repo: &Path) {
        match self.readout.merge_state(repo) {
            Some(conflict) => {
                self.merges.insert(repo.to_path_buf(), conflict);
                self.last_merge_repo = Some(repo.to_path_buf());
            }
            None => {
                self.merges.remove(repo);
                if self.last_merge_repo.as_deref() == Some(repo) {
                    self.last_merge_repo = self.merges.keys().next().cloned();
                }
            }
        }
    }

    /// Moves the repo to the head of the list, which reads recent first, and says it is not waiting on a lock.
    pub(super) fn touch(&mut self, repo: &Path) {
        self.row(repo).busy = false;
        self.reread_repo(repo);
        let path = repo.display().to_string();
        if let Some(at) = self.snapshot.repos.iter().position(|row| row.path == path) {
            let row = self.snapshot.repos.remove(at);
            self.snapshot.repos.insert(0, row);
        }
    }

    pub(super) fn want(&mut self, repo: &Path) {
        if self.hub {
            self.waits.entry(repo.to_path_buf()).or_insert(Wait::Wanted);
            self.burst.insert(repo.to_path_buf());
        }
    }

    pub(super) fn pushed(&mut self, event: &PushEvent) {
        if !self.hub {
            return;
        }
        match event {
            PushEvent::Started { repo, .. } => {
                self.waits.insert(repo.clone(), Wait::Pushing);
                self.burst.insert(repo.clone());
                self.snapshot.connection = Connection::Online;
            }
            PushEvent::Pushed { repo, .. } => {
                self.waits.remove(repo);
                self.snapshot.connection = Connection::Online;
                // The push may have bound the repo to a hub repo.
                self.reread_repo(repo);
                self.reread_if_open(repo);
            }
            PushEvent::Waiting { repo, message, .. } => {
                self.waits
                    .insert(repo.clone(), Wait::Waiting(message.clone()));
                self.snapshot.connection = Connection::Offline;
            }
            PushEvent::Failed { repo, message, .. } => {
                self.waits
                    .insert(repo.clone(), Wait::Failed(message.clone()));
                self.snapshot.connection = Connection::Refused;
            }
        }
    }

    pub(super) fn reread_if_open(&mut self, repo: &Path) {
        if self.focus.as_ref().is_some_and(|focus| focus.repo == repo) {
            self.reread_current();
        }
    }

    /// Re-reads the currently open set and drops its draft if a commit landed outside the panel (head commit moved or
    /// pending saves cleared).
    pub(super) fn reread_current(&mut self) {
        let had_saves = !self.read.saves.is_empty();
        let prev_commit = self
            .read
            .last_commit
            .as_ref()
            .map(|head| (head.at, head.message.clone()));
        self.reread();
        let next_commit = self
            .read
            .last_commit
            .as_ref()
            .map(|head| (head.at, head.message.clone()));
        let committed_externally = (had_saves && self.read.saves.is_empty())
            || (next_commit.is_some() && next_commit != prev_commit);
        if committed_externally && let Some(open) = &self.snapshot.open {
            self.drafts.remove(&open.path);
        }
    }

    pub(super) fn reread(&mut self) {
        self.read = self
            .focus
            .as_ref()
            .and_then(|focus| self.readout.read(&focus.repo, &focus.set_id, &focus.branch))
            .unwrap_or_default();
        if let Some(repo) = self.focus.as_ref().map(|focus| focus.repo.clone()) {
            self.reread_merge(&repo);
        }
    }

    /// Computes aggregate push phase, pending count, and active burst progress from per-repo waits.
    pub(super) fn derive_push(&mut self) {
        let first = |pick: fn(&Wait) -> Option<&str>| {
            self.waits
                .values()
                .find_map(|wait| pick(wait).map(str::to_string))
        };
        let (state, message) = if self.waits.values().any(|wait| *wait == Wait::Pushing) {
            (PushPhase::Pushing, None)
        } else if let Some(message) = first(|wait| match wait {
            Wait::Waiting(message) => Some(message),
            _ => None,
        }) {
            (PushPhase::Waiting, Some(message))
        } else if let Some(message) = first(|wait| match wait {
            Wait::Failed(message) => Some(message),
            _ => None,
        }) {
            (PushPhase::Failed, Some(message))
        } else {
            (PushPhase::Idle, None)
        };
        // A burst ends when no repo is waiting to go or going; its repos that finished, or stopped for a reason of
        // their own, are the arc's done.
        let unfinished = self
            .waits
            .values()
            .filter(|wait| matches!(wait, Wait::Wanted | Wait::Pushing))
            .count();
        if unfinished == 0 {
            self.burst.clear();
        }
        let progress = (state == PushPhase::Pushing).then(|| PushProgress {
            done: self.burst.len().saturating_sub(unfinished),
            total: self.burst.len(),
        });
        self.snapshot.push = PushState {
            state,
            pending: self.waits.len(),
            message,
            progress,
        };
    }

    /// Records a failed hub project bind for `repo` so its row offers one-click retry or project selection.
    pub fn record_failed_bind(&mut self, repo: &Path, project: String, message: String) {
        self.failed_binds
            .insert(repo.to_path_buf(), FailedBind { project, message });
        self.derive();
    }

    /// Re-reads `repo` after a hub bind succeeds, clearing any recorded bind failure.
    pub fn repo_bound(&mut self, repo: &Path) {
        self.failed_binds.remove(repo);
        self.reread_repo(repo);
        self.reread_if_open(repo);
        self.derive();
    }

    /// Removes `repo` from the tracked list and clears its per-repo reducer state.
    pub fn remove_repo(&mut self, repo: &Path) {
        let target = repo.display().to_string();
        let canonical = repo.canonicalize().ok();
        let matches = |candidate: &Path| {
            candidate == repo
                || canonical.as_deref().is_some_and(|canon| {
                    candidate == canon || candidate.canonicalize().ok().as_deref() == Some(canon)
                })
        };

        self.snapshot
            .repos
            .retain(|row| row.path != target && !matches(Path::new(&row.path)));
        self.waits.retain(|path, _| !matches(path));
        self.burst.retain(|path| !matches(path));
        self.hub_repos.retain(|path, _| !matches(path));
        self.repo_sets.retain(|path, _| !matches(path));
        self.failed_binds.retain(|path, _| !matches(path));
        self.merges.retain(|path, _| !matches(path));
        if self.last_merge_repo.as_deref().is_some_and(&matches) {
            self.last_merge_repo = self.merges.keys().next().cloned();
        }
        if self.adopting.as_deref().is_some_and(&matches) {
            self.adopting = None;
            self.snapshot.adopting = None;
        }
        self.snapshot
            .rename_proposals
            .retain(|proposal| !matches(Path::new(&proposal.repo)));
        if self
            .focus
            .as_ref()
            .is_some_and(|focus| matches(&focus.repo))
        {
            self.focus = None;
            self.read = Default::default();
            self.snapshot.open = None;
        }
        self.derive();
    }

    /// Updates a tracked repo's path after relocation, clearing unreachable status and re-reading its facts.
    pub fn relocate_repo(&mut self, old_path: &Path, new_path: &Path) {
        let old_str = old_path.display().to_string();
        let new_str = new_path.display().to_string();
        let old_canonical = old_path.canonicalize().ok();
        let matches_old = |candidate: &Path| {
            candidate == old_path
                || old_canonical.as_deref().is_some_and(|canon| {
                    candidate == canon || candidate.canonicalize().ok().as_deref() == Some(canon)
                })
        };

        if let Some(pos) = self
            .snapshot
            .repos
            .iter()
            .position(|row| row.path == old_str || matches_old(Path::new(&row.path)))
        {
            let row = &mut self.snapshot.repos[pos];
            row.path = new_str;
            row.name = name_of(new_path);
            row.unreachable = None;
            row.busy = false;
        } else {
            let row = self.row(new_path);
            row.unreachable = None;
            row.busy = false;
        }

        if old_path != new_path {
            self.waits.retain(|path, _| !matches_old(path));
            self.burst.retain(|path| !matches_old(path));
            self.hub_repos.retain(|path, _| !matches_old(path));
            self.repo_sets.retain(|path, _| !matches_old(path));
            if let Some(failed) = self.failed_binds.remove(old_path) {
                self.failed_binds.insert(new_path.to_path_buf(), failed);
            }
            self.merges.retain(|path, _| !matches_old(path));
            if self.last_merge_repo.as_deref().is_some_and(&matches_old) {
                self.last_merge_repo = self.merges.keys().next().cloned();
            }
            self.snapshot
                .rename_proposals
                .retain(|proposal| !matches_old(Path::new(&proposal.repo)));
        }

        self.reread_repo(new_path);
        self.reread_if_open(new_path);
        self.derive();
    }

    /// Returns tracked repository paths with failed, waiting, or queued pushes to retry immediately.
    /// Falls back to reachable tracked repositories when the hub connection is offline or refused.
    pub fn retry_repos(&self) -> Vec<PathBuf> {
        if !self.hub {
            return Vec::new();
        }
        let mut repos: Vec<PathBuf> = self
            .waits
            .iter()
            .filter_map(|(repo, wait)| match wait {
                Wait::Failed(_) | Wait::Waiting(_) | Wait::Wanted => Some(repo.clone()),
                Wait::Pushing => None,
            })
            .collect();
        if repos.is_empty()
            && matches!(
                self.snapshot.connection,
                Connection::Offline | Connection::Refused
            )
        {
            repos = self
                .snapshot
                .repos
                .iter()
                .filter(|row| row.unreachable.is_none())
                .map(|row| PathBuf::from(&row.path))
                .collect();
        }
        repos
    }
}
