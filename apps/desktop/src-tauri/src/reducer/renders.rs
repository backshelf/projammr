//! Render-card state and derivation for [`Reducer`].

use dit_projammr::daemon::renders::{RenderEvent, RenderState};

use crate::renders::shown_file;
use crate::snapshot::{RenderCard, RenderSet};

use super::{HubSetRef, Reducer};

/// How many renders that were added during this run stay on the panel as cards.
pub(super) const ADDED_SHOWN: usize = 3;

/// A render the producer turned down has no card.
pub(super) fn is_gone(render: &RenderEvent) -> bool {
    render.state == RenderState::Rejected
}

impl Reducer {
    /// The renders the engine holds, as it says them now: what a hub just attached starts with, and none when the hub
    /// is gone. Renders added before this run began are not shown again.
    pub fn set_renders(&mut self, renders: Vec<RenderEvent>) {
        let kept: Vec<RenderEvent> = renders
            .into_iter()
            .filter(|card| {
                !is_gone(card)
                    && (card.state != RenderState::Added || self.added.contains(&card.id))
            })
            .collect();
        for card in &kept {
            self.learn_duration(card);
        }
        self.renders = kept;
        self.trim_added();
        self.derive();
    }

    /// One render changed: it joins the cards, takes its place among them, or leaves when it was rejected.
    pub(super) fn render(&mut self, card: &RenderEvent) {
        let at = self.renders.iter().position(|held| held.id == card.id);
        if is_gone(card) {
            if let Some(at) = at {
                self.renders.remove(at);
            }
            return;
        }
        if card.state == RenderState::Added && !self.added.contains(&card.id) {
            self.added.push(card.id);
        }
        self.learn_duration(card);
        match at {
            Some(at) => self.renders[at] = card.clone(),
            None => self.renders.push(card.clone()),
        }
        self.trim_added();
    }

    /// Reads how long the file a card shows plays, once per file.
    fn learn_duration(&mut self, render: &RenderEvent) {
        if render.state == RenderState::Waiting {
            return;
        }
        let Some(file) = shown_file(render) else {
            return;
        };
        if !self.durations.contains_key(&file.path) {
            let duration = self.readout.duration_ms(&file.path);
            self.durations.insert(file.path.clone(), duration);
        }
    }

    /// Only the newest few added renders stay as cards.
    fn trim_added(&mut self) {
        let from = self.added.len().saturating_sub(ADDED_SHOWN);
        let newest: Vec<u64> = self.added[from..].to_vec();
        self.renders
            .retain(|card| card.state != RenderState::Added || newest.contains(&card.id));
    }

    /// The cards: each render with how long it plays, the set it matched and the other sets of its repo.
    pub(super) fn derive_renders(&mut self) {
        let host = self.snapshot.auth.host.as_deref();
        let on_host = |set: &&HubSetRef| Some(set.instance.as_str()) == host;
        let cards: Vec<RenderCard> = self
            .renders
            .iter()
            .map(|render| {
                // The sets of the repo that holds the render's session; every repo's when none does.
                let home = render.session_id.and_then(|id| {
                    self.repo_sets.iter().find(|(_, sets)| {
                        sets.iter().any(|set| set.session_id == id && on_host(&set))
                    })
                });
                let mut pool: Vec<&HubSetRef> = match home {
                    Some((_, sets)) => sets.iter().filter(on_host).collect(),
                    None => self.repo_sets.values().flatten().filter(on_host).collect(),
                };
                pool.sort_by(|a, b| (&a.name, a.session_id).cmp(&(&b.name, b.session_id)));
                pool.dedup_by_key(|set| set.session_id);
                let web_path = render.session_id.and_then(|session_id| {
                    if let Some(hub_set) = self
                        .hub_set
                        .as_ref()
                        .filter(|set| self.hub && set.session_id == session_id)
                    {
                        return Some(match &hub_set.track {
                            Some(track) => {
                                format!("/project/{}/track/{}", hub_set.project_id, track.id)
                            }
                            None => {
                                format!("/project/{}/session/{}", hub_set.project_id, session_id)
                            }
                        });
                    }
                    let (repo_path, _) = home?;
                    let hub = self
                        .hub_repos
                        .get(repo_path)
                        .filter(|hub| Some(hub.instance.as_str()) == host)?;
                    let project = self.repo_projects.get(&hub.repo_id)?;
                    Some(format!("/project/{project}/session/{session_id}"))
                });
                RenderCard {
                    render: render.clone(),
                    duration_ms: shown_file(render)
                        .and_then(|file| self.durations.get(&file.path).copied().flatten()),
                    set: render.session_id.and_then(|id| {
                        pool.iter()
                            .find(|set| set.session_id == id)
                            .map(|set| set.name.clone())
                    }),
                    other_sets: pool
                        .iter()
                        .filter(|set| Some(set.session_id) != render.session_id)
                        .map(|set| RenderSet {
                            session_id: set.session_id,
                            name: set.name.clone(),
                        })
                        .collect(),
                    web_path,
                }
            })
            .collect();
        self.snapshot.renders = cards;
    }
}
