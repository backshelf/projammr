//! Folds what the daemon reports into the [`Snapshot`] the panel and the bar read.
//!
//! Everything that is a decision about what the panel shows lives here and runs without a window, a repo or a
//! clock: the repo is read through [`Readout`], which a test replaces. Each mutator ends in [`Reducer::derive`], so
//! the fields that are functions of the others (the saves' push dots, the push state, the bar's title) are never
//! stale.

mod adopt;
mod push;
mod renders;
#[cfg(test)]
mod tests;

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::sync::Arc;

use dit_core::{Clause, SetMeta, StructureTrack, TrackKind};
use dit_daemon::event::{DaemonEvent, OpenSetInfo, Origin, UntrackedReason};
use dit_daemon::script::{ScriptEvent, ScriptMessage, ScriptTrack};
use dit_projammr::daemon::ProjammrEvent;
use dit_projammr::daemon::renders::RenderEvent;

use crate::core::Newer;
use crate::snapshot::{
    Artwork, Auth, BackfillState, BranchRow, Connection, FailedBind, HeadCommit, Incoming,
    LastCommit, MergeConflictSnapshot, OpenSet, OpenTrack, PausedConflict, PendingRestore,
    RestoreState, SavePush, SaveRow, ScriptPhase, Settings, Snapshot, SyncStep, TrackChoice,
    TrackProposal, UntrackedSet, UpdateState,
};

/// How many notices the panel keeps: the newest.
const NOTICES: usize = 5;

/// What the open set's repo says about it.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct SetReadout {
    /// Active branches of the open set (`main` first, then alphabetically).
    pub branches: Vec<BranchRow>,
    /// The saves since the set's last commit, newest first.
    pub saves: Vec<SaveRow>,
    pub last_commit: Option<HeadCommit>,
    /// Seconds in the set since the last commit.
    pub time_since_commit: Option<u64>,
    /// The set has no commit of the user's.
    pub first_commit: bool,
    /// The head commit's save's meta.
    pub head_meta: Option<SetMeta>,
    /// The newest save's meta, else the head's.
    pub latest_meta: Option<SetMeta>,
    /// The suggested message's parts, head to newest save.
    pub clauses: Vec<Clause>,
    /// The tracks whose content changed since the head.
    pub tracks_changed: Vec<String>,
    /// The hub session the set is, once a push has made it one on the instance the repo is bound to.
    pub session_id: Option<i64>,
}

/// What the hub knows of a set's session that the panel shows, read by the app.
#[derive(Debug, Clone, PartialEq)]
pub struct HubSet {
    /// The set file the facts are of.
    pub path: String,
    pub session_id: i64,
    pub project_id: i64,
    pub artwork: Option<Artwork>,
    /// The session already has a track.
    pub has_track: bool,
    /// The track the session is linked to, when assigned.
    pub track: Option<OpenTrack>,
    /// The hub's tracks the set may be, best first; read while the session has none.
    pub choices: Vec<TrackChoice>,
}

/// What the app asks the hub about the open set.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HubTarget {
    pub path: String,
    pub session_id: i64,
    /// The set's name, and its folder's without ` Project`: what a track is matched to.
    pub set_name: String,
    pub folder_name: String,
}

/// A repo's hub repo: the instance it was bound on and its id there.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HubRepo {
    pub instance: String,
    pub repo_id: i64,
}

/// A set of a repo that is a session on the hub.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HubSetRef {
    /// The instance the repo is bound to.
    pub instance: String,
    pub session_id: i64,
    pub name: String,
}

/// What a repo says of itself for the repo list.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct RepoFacts {
    /// The newest commit of any set and branch.
    pub last_commit: Option<LastCommit>,
    /// Epoch milliseconds of the newest save or commit.
    pub last_active_at: Option<i64>,
    pub hub: Option<HubRepo>,
    /// The repo's sets that were pushed to its hub as sessions.
    pub hub_sets: Vec<HubSetRef>,
}

/// What the machine says of Live's script.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct ScriptFacts {
    /// Live is installed on this computer.
    pub live_found: bool,
    /// The script is in Live's User Library.
    pub installed: bool,
    /// The folder it is installed in; `None` while it is not.
    pub path: Option<String>,
}

/// What the adopt offer says of a project folder.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct FolderFacts {
    /// The names of the sets of the DAW the folder holds.
    pub sets: Vec<String>,
    /// The sync service the folder sits in.
    pub synced_by: Option<String>,
}

/// Reads a repo, and a folder that is not one yet.
pub trait Readout: Send + Sync {
    /// One branch of a set. `None` when the repo cannot be read now (moved, locked for good): the panel then shows
    /// nothing of it.
    fn read(&self, repo: &Path, set_id: &str, branch: &str) -> Option<SetReadout>;

    /// The `#rrggbb` of a DAW palette entry, for the tracks its script reports by index.
    fn track_colour(&self, _daw: Option<&str>, _index: i64) -> Option<String> {
        None
    }

    /// The display name a saved set writes for a live device with `class_name` and `name`.
    fn device_display_name(&self, _daw: Option<&str>, _class_name: &str, name: &str) -> String {
        name.to_string()
    }

    /// The repo as a row of the list shows it; nothing when it cannot be read.
    fn repo(&self, _repo: &Path) -> RepoFacts {
        RepoFacts::default()
    }

    /// The folder as the adopt offer describes it.
    fn folder(&self, _folder: &Path) -> FolderFacts {
        FolderFacts::default()
    }

    /// How long the audio file at `path` plays, in milliseconds; `None` when it cannot be read.
    fn duration_ms(&self, _file: &Path) -> Option<u64> {
        None
    }

    /// Active merge or rebase conflict state in `repo`, if `.dit/MERGE_STATE` or `.dit/REBASE_STATE` exists.
    fn merge_state(&self, _repo: &Path) -> Option<MergeConflictSnapshot> {
        None
    }
}

/// The branch the panel is showing.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Focus {
    repo: PathBuf,
    set_id: String,
    branch: String,
}

/// Where one repo stands with the hub.
#[derive(Debug, Clone, PartialEq, Eq)]
enum Wait {
    Wanted,
    Pushing,
    Waiting(String),
    Failed(String),
}

pub struct Reducer {
    snapshot: Snapshot,
    readout: Arc<dyn Readout>,
    focus: Option<Focus>,
    /// The open set's branch as the repo gave it, before the push overlay.
    read: SetReadout,
    /// Repos with something not yet on the hub. Empty without a hub.
    waits: BTreeMap<PathBuf, Wait>,
    /// A hub sign-in is held and its pushes are routed.
    hub: bool,
    script: ScriptFacts,
    /// The hub repo each tracked repo is bound to.
    hub_repos: BTreeMap<PathBuf, HubRepo>,
    /// Failed hub project binds by repo path, kept until the repo binds, is untracked, or is relocated.
    failed_binds: BTreeMap<PathBuf, FailedBind>,
    /// The hub project each hub repo is in, by repo id: what turns a repo into a page of the web.
    repo_projects: BTreeMap<i64, i64>,
    /// The commit box's text for each set, by the set file's path.
    drafts: HashMap<String, String>,
    /// The tracks the script last said the open document has, and which document that was.
    live: Option<Vec<StructureTrack>>,
    script_document: Option<String>,
    /// The hub's word on one set's session, which the readout's session decides is still the open set's.
    hub_set: Option<HubSet>,
    /// What the hub last said it holds beyond this computer, with the set file and branch it was said of.
    incoming: Option<(String, String, Newer)>,
    sync_step: Option<SyncStep>,
    /// The renders the engine has not rejected, as it last said them.
    renders: Vec<RenderEvent>,
    /// Renders that were added during this run, oldest first; only these (and the newest few) stay as cards.
    added: Vec<u64>,
    /// How long each audio file shown on a card plays, read once.
    durations: HashMap<PathBuf, Option<u64>>,
    /// The sets of each tracked repo that are sessions on the hub.
    repo_sets: BTreeMap<PathBuf, Vec<HubSetRef>>,
    /// The repo the panel just adopted, by the path the daemon tracks it under, while its sets' first saves land.
    adopting: Option<PathBuf>,
    /// The repos wanted by the hub since it was last caught up: what a push's progress counts.
    burst: BTreeSet<PathBuf>,
    /// Active merge or rebase conflict states discovered in tracked repos (keyed by repo path).
    merges: BTreeMap<PathBuf, MergeConflictSnapshot>,
    /// Repo whose paused conflict was explicitly opened from Repos (or kept open when Live closed that set).
    selected_merge_repo: Option<PathBuf>,
}

pub(super) fn name_of(path: &Path) -> String {
    path.file_name().map_or_else(
        || path.display().to_string(),
        |name| name.to_string_lossy().into_owned(),
    )
}

pub(super) fn stem_of(path: &Path) -> String {
    path.file_stem().map_or_else(
        || path.display().to_string(),
        |stem| stem.to_string_lossy().into_owned(),
    )
}

/// The title a new track for a set would have: the folder's name without ` Project`, the set's name when the folder
/// has none or is nothing but that word.
pub fn new_track_title(folder: Option<&str>, set_name: &str) -> String {
    folder
        .map(|folder| name_of(Path::new(folder)))
        .map(|name| {
            name.strip_suffix(" Project")
                .unwrap_or(&name)
                .trim()
                .to_string()
        })
        .filter(|title| !title.is_empty())
        .unwrap_or_else(|| set_name.to_string())
}

/// A track the script reported, as the structure a save's meta holds.
fn structure_track(track: &ScriptTrack, readout: &dyn Readout) -> StructureTrack {
    StructureTrack {
        kind: match track.kind.as_str() {
            "audio" => TrackKind::Audio,
            "midi" => TrackKind::Midi,
            "return" => TrackKind::Return,
            "group" => TrackKind::Group,
            "master" => TrackKind::Master,
            _ => TrackKind::Other,
        },
        name: track.name.clone(),
        devices: track
            .devices
            .iter()
            .map(|device| {
                readout.device_display_name(
                    None,
                    device.class_name.as_deref().unwrap_or(""),
                    &device.name,
                )
            })
            .collect(),
        id: Some(track.id),
        group_id: track.group_id,
        color: track
            .color
            .and_then(|index| readout.track_colour(None, index)),
    }
}

impl Reducer {
    pub fn new(snapshot: Snapshot, readout: Arc<dyn Readout>) -> Reducer {
        let mut merges = BTreeMap::new();
        if let Some(merge) = snapshot.merge.clone() {
            let repo = PathBuf::from(&merge.repo);
            merges.insert(repo, merge);
        }
        let mut reducer = Reducer {
            script: ScriptFacts {
                live_found: snapshot.script.state != ScriptPhase::LiveNotFound,
                installed: matches!(
                    snapshot.script.state,
                    ScriptPhase::Installed | ScriptPhase::Connected
                ),
                path: snapshot.script.path.clone(),
            },
            snapshot,
            readout,
            focus: None,
            read: SetReadout::default(),
            waits: BTreeMap::new(),
            hub: false,
            hub_repos: BTreeMap::new(),
            failed_binds: BTreeMap::new(),
            repo_projects: BTreeMap::new(),
            drafts: HashMap::new(),
            live: None,
            script_document: None,
            hub_set: None,
            incoming: None,
            sync_step: None,
            renders: Vec::new(),
            added: Vec::new(),
            durations: HashMap::new(),
            repo_sets: BTreeMap::new(),
            adopting: None,
            burst: BTreeSet::new(),
            merges,
            selected_merge_repo: None,
        };
        reducer.derive();
        reducer
    }

    pub fn snapshot(&self) -> &Snapshot {
        &self.snapshot
    }

    /// Takes in one thing the daemon reported.
    pub fn apply(&mut self, event: &DaemonEvent) {
        if let DaemonEvent::SaveRecorded {
            repo,
            file,
            origin: Origin::Adopt,
            ..
        } = event
        {
            self.adopt_saved(repo, file);
        }
        match event {
            DaemonEvent::SaveRecorded { repo, .. } => {
                self.touch(repo);
                self.want(repo);
                self.reread_if_open(repo);
            }
            DaemonEvent::Committed {
                repo,
                set_id,
                branch,
                ..
            } => {
                self.clear_draft_for(repo, set_id, branch);
                self.touch(repo);
                self.want(repo);
                self.reread_if_open(repo);
            }
            DaemonEvent::OpenSet(info) => self.open(info.as_ref()),
            DaemonEvent::LiveRunning(running) => self.snapshot.live = *running,
            DaemonEvent::Script(ScriptEvent::Connected { live, .. }) => {
                self.live = None;
                self.script_document = None;
                self.snapshot.script.live = Some(live.clone());
                self.show_script();
            }
            DaemonEvent::Script(ScriptEvent::Disconnected) => self.script_gone(),
            DaemonEvent::Script(ScriptEvent::Message(message)) => self.script_said(message),
            DaemonEvent::AdoptOffer { folder, set } => self.offer(folder, set),
            DaemonEvent::RepoTracked { repo } => self.tracked(repo),
            DaemonEvent::RepoUnreachable { repo, message } => {
                self.row(repo).unreachable = Some(message.clone());
                self.waits.remove(repo);
            }
            DaemonEvent::RepoBusy { repo } => self.row(repo).busy = true,
            DaemonEvent::GaveUp { file, .. } => self.notice(format!(
                "{} stayed unreadable, so dit left it. It is tried again when it changes.",
                name_of(file)
            )),
            DaemonEvent::RepoError { message, .. } => self.notice(message.clone()),
            DaemonEvent::Push(push) => self.pushed(push),
            DaemonEvent::SignedOut { host } => {
                let host = self
                    .snapshot
                    .auth
                    .host
                    .clone()
                    .unwrap_or_else(|| host.clone());
                self.snapshot.auth = Auth {
                    state: crate::snapshot::AuthState::Revoked,
                    host: Some(host),
                    pending: None,
                };
                self.snapshot.connection = Connection::Refused;
                self.waits.clear();
            }
            DaemonEvent::RenameProposal {
                repo,
                old_set_id,
                old_file,
                new_file,
                confidence,
            } => self.rename_proposal(repo, old_set_id, old_file, new_file, *confidence),
            DaemonEvent::Launched | DaemonEvent::Adopted { .. } => {}
        }
        self.derive();
    }

    /// Folds an event from the Projammr-extended daemon (generic daemon events plus heartbeat
    /// refusals and render cards) into the snapshot.
    pub fn apply_projammr(&mut self, event: &ProjammrEvent) {
        match event {
            ProjammrEvent::Daemon(daemon) => self.apply(daemon),
            ProjammrEvent::MachineRefused { message } => {
                self.snapshot.connection = Connection::Refused;
                self.snapshot.machine.refused = self.snapshot.machine.name.take();
                self.notice(message.clone());
                self.derive();
            }
            ProjammrEvent::Render(card) => {
                self.render(card);
                self.derive();
            }
            ProjammrEvent::RejectionsSynced => {}
        }
    }

    /// Reads the open set's repo again: what a commit made outside the daemon, or the passing of time, changed.
    pub fn refresh(&mut self) {
        self.reread_current();
        let tracked: Vec<PathBuf> = self.merges.keys().cloned().collect();
        for repo in tracked {
            self.reread_merge(&repo);
        }
        self.derive();
    }

    /// Reads any active `.dit/MERGE_STATE` or `.dit/REBASE_STATE` in `repo` and recomputes the snapshot.
    pub fn refresh_merge(&mut self, repo: &Path) {
        self.reread_merge(repo);
        self.derive();
    }

    /// Opens a repo's paused conflict in `snapshot.merge` on demand (e.g. from the Repos screen).
    pub fn select_merge(&mut self, repo: &Path) -> Result<(), String> {
        self.reread_merge(repo);
        if !self.merges.contains_key(repo) {
            return Err("No paused track choices found for that project.".to_string());
        }
        self.selected_merge_repo = Some(repo.to_path_buf());
        self.derive();
        Ok(())
    }

    /// Clears any explicitly selected paused conflict so `snapshot.merge` follows only the focused repo.
    pub fn clear_selected_merge(&mut self) {
        if self.selected_merge_repo.take().is_some() {
            self.derive();
        }
    }

    pub fn set_auth(&mut self, auth: Auth) {
        self.snapshot.auth = auth;
        self.derive();
    }

    /// Whether a hub sign-in is held, and the name this machine beats as. Without one nothing is pushed.
    pub fn set_hub(&mut self, machine: Option<String>) {
        self.hub = machine.is_some();
        self.snapshot.machine.name = machine;
        self.snapshot.machine.refused = None;
        self.snapshot.connection = if self.hub {
            Connection::Online
        } else {
            self.waits.clear();
            Connection::NoHub
        };
        self.derive();
    }

    /// What the machine says of Live's script: whether Live is installed and the script is, and where. The snapshot's
    /// script state follows, a connected script staying connected.
    pub fn set_script(&mut self, facts: ScriptFacts) {
        self.script = facts;
        self.show_script();
        self.derive();
    }

    /// Whether a newer release is on offer, and how far taking it is.
    pub fn set_update(&mut self, update: UpdateState) {
        self.snapshot.update = update;
    }

    /// How the backfill run stands, `None` with no run or once every folder is finished.
    pub fn set_backfill(&mut self, backfill: Option<BackfillState>) {
        self.snapshot.backfill = backfill;
    }

    pub fn set_screen_recording(&mut self, granted: bool) {
        self.snapshot.permissions.screen_recording = granted;
    }

    pub fn set_settings(&mut self, settings: Settings) {
        self.snapshot.settings = settings;
    }

    /// The restore link the panel shows, or none once it is let go (which also ends whatever the restore screen
    /// said).
    pub fn set_pending_restore(&mut self, restore: Option<PendingRestore>) {
        let same_commit = restore
            .as_ref()
            .zip(self.snapshot.pending_restore.as_ref())
            .is_some_and(|(new, held)| new.commit_id == held.commit_id);
        if !same_commit {
            self.snapshot.restore = RestoreState::Idle;
        }
        self.snapshot.pending_restore = restore;
    }

    /// What the hub said of the commit the restore link names, when that is still the commit shown.
    pub fn fill_pending_restore(&mut self, commit_id: i64, fill: impl FnOnce(&mut PendingRestore)) {
        if let Some(pending) = self
            .snapshot
            .pending_restore
            .as_mut()
            .filter(|pending| pending.commit_id == commit_id)
        {
            fill(pending);
        }
    }

    pub fn set_restore(&mut self, restore: RestoreState) {
        self.snapshot.restore = restore;
        self.derive();
    }

    pub fn notice(&mut self, text: String) {
        self.snapshot.notices.retain(|held| *held != text);
        self.snapshot.notices.push(text);
        let extra = self.snapshot.notices.len().saturating_sub(NOTICES);
        self.snapshot.notices.drain(..extra);
    }

    pub fn clear_notices(&mut self) {
        self.snapshot.notices.clear();
    }

    /// Keeps `text` as the commit box's text for the set file at `set`; an empty one lets the draft go.
    pub fn set_draft(&mut self, set: String, text: String) {
        if text.is_empty() {
            self.drafts.remove(&set);
        } else {
            self.drafts.insert(set, text);
        }
        self.show_draft();
    }

    /// Clears stored drafts for sets inside `folder` (a commit made via the cli over the socket).
    pub fn clear_drafts_in(&mut self, folder: &Path) {
        self.drafts
            .retain(|set, _| !Path::new(set).starts_with(folder));
        self.show_draft();
    }

    /// Clears the open set's draft when the daemon reports a commit on its branch.
    fn clear_draft_for(&mut self, repo: &Path, set_id: &str, branch: &str) {
        let matches_focus = self.focus.as_ref().is_some_and(|focus| {
            focus.repo == repo && focus.set_id == set_id && focus.branch == branch
        });
        if matches_focus && let Some(open) = &self.snapshot.open {
            self.drafts.remove(&open.path);
        }
    }

    /// What the app asks the hub about the open set; `None` while there is nothing to ask (no sign-in, or the set is
    /// not a session on the hub yet).
    pub fn hub_target(&self) -> Option<HubTarget> {
        let open = self.snapshot.open.as_ref().filter(|_| self.hub)?;
        Some(HubTarget {
            path: open.path.clone(),
            session_id: self.read.session_id?,
            set_name: open.name.clone(),
            folder_name: new_track_title(open.repo.as_deref(), &open.name),
        })
    }

    /// What the hub said of a set's session.
    pub fn set_hub_set(&mut self, set: HubSet) {
        self.hub_set = Some(set);
        self.derive();
    }

    /// What the hub said it holds beyond this computer of a set file's branch.
    pub fn set_incoming(&mut self, path: String, branch: String, newer: Option<Newer>) {
        self.incoming = newer.map(|newer| (path, branch, newer));
        self.derive();
    }

    pub fn set_sync_step(&mut self, step: Option<SyncStep>) {
        self.sync_step = step;
        self.derive();
    }

    /// The hub's newer commits, while they are of the open set's branch and a sign-in is held.
    fn derive_incoming(&mut self) {
        let open = self.snapshot.open.as_ref().filter(|_| self.hub);
        self.snapshot.incoming = self
            .incoming
            .as_ref()
            .filter(|(path, branch, _)| {
                open.is_some_and(|open| {
                    open.path == *path && open.branch.as_deref() == Some(branch.as_str())
                })
            })
            .map(|(_, _, newer)| Incoming {
                count: newer.count,
                machine: newer.machine.clone(),
                diverged: newer.diverged,
                step: self.sync_step,
            });
    }

    /// What the script said of the open document's tracks.
    fn script_said(&mut self, message: &ScriptMessage) {
        match message {
            ScriptMessage::Tracks { tracks } => {
                self.live = Some(
                    tracks
                        .iter()
                        .map(|track| structure_track(track, self.readout.as_ref()))
                        .collect(),
                );
            }
            ScriptMessage::Document { path, .. } => {
                if self.script_document != *path {
                    self.live = None;
                    self.script_document = path.clone();
                }
            }
            ScriptMessage::Closed => {
                self.live = None;
                self.script_document = None;
            }
            ScriptMessage::Song { .. } | ScriptMessage::Transport { .. } => {}
        }
    }

    fn script_gone(&mut self) {
        self.live = None;
        self.script_document = None;
        self.snapshot.script.live = None;
        self.show_script();
    }

    /// The script's state, from what the machine says of it and whether it has said hello.
    fn show_script(&mut self) {
        let state = if self.snapshot.script.live.is_some() {
            ScriptPhase::Connected
        } else if !self.script.live_found {
            ScriptPhase::LiveNotFound
        } else if self.script.installed {
            ScriptPhase::Installed
        } else {
            ScriptPhase::NotInstalled
        };
        self.snapshot.script.state = state;
        self.snapshot.script.path = self.script.path.clone();
    }

    fn open(&mut self, info: Option<&OpenSetInfo>) {
        let prev_repo = self.focus.as_ref().map(|focus| focus.repo.clone());
        let next_repo = info.and_then(|info| info.repo.clone());
        if info.is_some() {
            if next_repo != self.selected_merge_repo {
                self.selected_merge_repo = None;
            }
        } else if let Some(prev) = prev_repo
            && self.merges.contains_key(&prev)
        {
            // Keep the active conflict screen open when the producer closes the conflicting set in Live
            // so they can apply their choices without getting bounced out.
            self.selected_merge_repo = Some(prev);
        }
        self.focus = info.and_then(|info| {
            Some(Focus {
                repo: info.repo.clone()?,
                set_id: info.set_id.clone()?,
                branch: info.branch.clone()?,
            })
        });
        self.snapshot.open = info.map(|info| OpenSet {
            path: info.path.display().to_string(),
            name: stem_of(&info.path),
            repo: info.repo.as_ref().map(|repo| repo.display().to_string()),
            branch: info.branch.clone(),
            signal: info.signal.into(),
            web_path: None,
            track: None,
            untracked: info.untracked.as_ref().map(|reason| match reason {
                UntrackedReason::ProjectFolder { folder } => UntrackedSet::ProjectFolder {
                    folder: folder.display().to_string(),
                    name: name_of(folder),
                },
                UntrackedReason::PendingFirstSave { repo } => UntrackedSet::PendingFirstSave {
                    repo: repo.display().to_string(),
                    name: name_of(repo),
                },
                UntrackedReason::NestedInRepo { repo } => UntrackedSet::NestedInRepo {
                    repo: repo.display().to_string(),
                    name: name_of(repo),
                },
                UntrackedReason::OutsideProject => UntrackedSet::OutsideProject,
            }),
        });
        if let Some(offer) = &self.snapshot.adopt_offer {
            let still_inside = info.is_some_and(|info| info.path.starts_with(&offer.folder));
            if !still_inside {
                self.snapshot.adopt_offer = None;
            }
        }
        self.reread();
    }

    /// What the hub says of the open set's session, when it is the one the facts are of and a sign-in is held.
    fn derive_hub_set(&mut self) {
        let open = self.snapshot.open.as_ref();
        let hub_set = self
            .hub_set
            .as_ref()
            .filter(|set| self.hub && open.is_some_and(|open| open.path == set.path))
            .filter(|set| self.read.session_id == Some(set.session_id));
        let proposal = hub_set
            .filter(|set| !set.has_track)
            .zip(open)
            .map(|(set, open)| TrackProposal {
                choices: set.choices.clone(),
                new_track: new_track_title(open.repo.as_deref(), &open.name),
            });
        self.snapshot.artwork = hub_set.and_then(|set| set.artwork.clone());
        self.snapshot.track_proposal = proposal;
        let track = hub_set.and_then(|set| set.track.clone());
        let web_path = hub_set.map(|set| match &set.track {
            // The song with this set open over it, so its history is one step away.
            Some(track) => format!(
                "/project/{}/track/{}?studio=overview&session={}",
                set.project_id, track.id, set.session_id
            ),
            None => format!("/project/{}/session/{}", set.project_id, set.session_id),
        });
        self.snapshot.live_tracks = self
            .live
            .clone()
            .filter(|_| open.is_some_and(|open| open.signal == crate::snapshot::Signal::Script));
        if let Some(open) = &mut self.snapshot.open {
            open.web_path = web_path;
            open.track = track;
        }
    }

    /// The commit box's text for the open set.
    fn show_draft(&mut self) {
        self.snapshot.draft = self
            .snapshot
            .open
            .as_ref()
            .and_then(|open| self.drafts.get(&open.path))
            .cloned()
            .unwrap_or_default();
    }

    /// Recomputes what is a function of the rest.
    fn derive(&mut self) {
        let pushing_here = self
            .focus
            .as_ref()
            .is_some_and(|focus| self.waits.get(&focus.repo) == Some(&Wait::Pushing));
        let overlay = |push: SavePush| match push {
            SavePush::Pending if pushing_here => SavePush::Pushing,
            other => other,
        };
        self.snapshot.branches = self.read.branches.clone();
        self.snapshot.saves = self
            .read
            .saves
            .iter()
            .map(|row| SaveRow {
                push: overlay(row.push),
                ..row.clone()
            })
            .collect();
        self.snapshot.last_commit = self.read.last_commit.as_ref().map(|head| HeadCommit {
            push: overlay(head.push),
            ..head.clone()
        });
        self.snapshot.time_since_commit = self.read.time_since_commit;
        self.snapshot.first_commit = self.read.first_commit;
        self.snapshot.head_meta = self.read.head_meta.clone();
        self.snapshot.latest_meta = self.read.latest_meta.clone();
        self.snapshot.clauses = self.read.clauses.clone();
        self.snapshot.tracks_changed = self.read.tracks_changed.clone();
        self.show_draft();
        self.derive_hub_set();
        self.derive_incoming();

        let host = self.snapshot.auth.host.as_deref();
        for row in &mut self.snapshot.repos {
            let repo_path = Path::new(&row.path);
            let hub = self
                .hub_repos
                .get(repo_path)
                .filter(|hub| Some(hub.instance.as_str()) == host);
            row.bound = hub.is_some();
            if row.bound {
                self.failed_binds.remove(repo_path);
            }
            row.failed_bind = if row.bound {
                None
            } else {
                self.failed_binds.get(repo_path).cloned()
            };
            row.web_path = hub.and_then(|hub| {
                let project = self.repo_projects.get(&hub.repo_id)?;
                Some(format!("/project/{project}/repo/{}", hub.repo_id))
            });
            row.paused_conflict = self.merges.get(repo_path).map(|merge| {
                let resolved = merge
                    .conflicts
                    .iter()
                    .filter(|conflict| merge.picks.contains_key(&conflict.key))
                    .count();
                PausedConflict {
                    mode: merge.mode,
                    set: merge.set.clone(),
                    target_branch: merge.target_branch.clone(),
                    source_branch: merge.source_branch.clone(),
                    resolved,
                    total: merge.conflicts.len(),
                }
            });
        }

        self.derive_push();
        self.derive_renders();
        self.snapshot.merge = self
            .selected_merge_repo
            .as_ref()
            .and_then(|repo| self.merges.get(repo))
            .or_else(|| {
                self.focus
                    .as_ref()
                    .and_then(|focus| self.merges.get(&focus.repo))
            })
            .cloned()
            .map(|mut merge| {
                merge.target_open_in_live = crate::core::live_has_set_open(
                    self.snapshot.live,
                    self.snapshot.open.as_ref(),
                    &merge.target_file,
                );
                merge
            });
        let live = self.snapshot.live;
        let open = self.snapshot.open.clone();
        if let RestoreState::Failed {
            existing: Some(path),
            existing_open_in_daw,
            ..
        } = &mut self.snapshot.restore
        {
            *existing_open_in_daw = crate::core::live_has_set_open(live, open.as_ref(), path);
        }
        self.snapshot.bar_title = self.snapshot.title();
    }
}
