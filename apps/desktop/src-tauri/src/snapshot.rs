//! The panel's one view of the app, as `src/ipc.ts` types it. The shapes are held to `fixtures/snapshot.json` by a
//! test here and a test in the web: a field changed on one side and not the other fails a test.

use std::collections::BTreeMap;

use dit_core::{Clause, SetMeta, StructureTrack, TrackConflict, TrackPick};
use dit_projammr::daemon::renders::{RenderEvent, RenderState};
use serde::{Deserialize, Serialize};

use crate::bar::{BarState, bar_label, bar_title, waiting_renders};

/// Operating system hosting the dit app, sent to the panel so copy and shortcuts adapt to the platform.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Platform {
    Macos,
    Windows,
    Linux,
}

impl Platform {
    /// The platform this binary targets.
    pub const fn current() -> Self {
        #[cfg(target_os = "macos")]
        {
            Platform::Macos
        }
        #[cfg(target_os = "windows")]
        {
            Platform::Windows
        }
        #[cfg(not(any(target_os = "macos", target_os = "windows")))]
        {
            Platform::Linux
        }
    }
}

/// Host machine properties exposed to the panel in [`Snapshot`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Host {
    pub platform: Platform,
}

impl Host {
    pub const fn current() -> Self {
        Host {
            platform: Platform::current(),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum AuthState {
    SignedOut,
    SigningIn,
    SignedIn,
    Revoked,
    KeychainLocked,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Pending {
    pub user_code: String,
    pub verification_uri: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Auth {
    pub state: AuthState,
    pub host: Option<String>,
    pub pending: Option<Pending>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Machine {
    pub name: Option<String>,
    /// The name the hub refused, which another of the account's machines has.
    pub refused: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Connection {
    Online,
    Offline,
    NoHub,
    Refused,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Signal {
    Script,
    Log,
    Title,
    Saves,
}

impl From<dit_core::Signal> for Signal {
    fn from(signal: dit_core::Signal) -> Self {
        match signal {
            dit_core::Signal::Script => Signal::Script,
            dit_core::Signal::Log => Signal::Log,
            dit_core::Signal::Title => Signal::Title,
            dit_core::Signal::Saves => Signal::Saves,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenTrack {
    pub id: i64,
    pub title: String,
}

/// Why the open set is not tracked by a repo (`OpenSet::repo` is `None`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "kebab-case")]
pub enum UntrackedSet {
    /// Its parent folder is a DAW project folder that dit does not track yet.
    ProjectFolder { folder: String, name: String },
    /// A direct-child set file inside an already-tracked repo waiting for its first save to land.
    PendingFirstSave { repo: String, name: String },
    /// Inside a subfolder of an already-tracked repo (for example `Backup/` or an accidental nested project folder).
    NestedInRepo { repo: String, name: String },
    /// Outside any tracked repo and not inside a DAW project folder.
    OutsideProject,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenSet {
    pub path: String,
    pub name: String,
    pub repo: Option<String>,
    pub branch: Option<String>,
    pub signal: Signal,
    /// The set's page on the instance, for `open_web`; `None` until a push has made the set a session there.
    pub web_path: Option<String>,
    /// The track the set's hub session is linked to, when assigned.
    pub track: Option<OpenTrack>,
    /// Why the set is not tracked when `repo` is `None`; `None` when tracked.
    pub untracked: Option<UntrackedSet>,
}

/// One active branch of the open set, for the masthead's branch picker.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BranchRow {
    pub name: String,
    pub file: String,
    pub save_count: usize,
    pub working_changed: bool,
}

/// A detected set rename awaiting confirmation: a tracked main set vanished and a structurally similar untracked set
/// appeared in the same repo.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RenameProposal {
    pub repo: String,
    pub old_set_id: String,
    pub old_file: String,
    pub new_file: String,
    pub old_name: String,
    pub new_name: String,
    pub confidence: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SavePush {
    Pending,
    Pushing,
    Pushed,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SaveRow {
    pub id: String,
    pub at: i64,
    pub file: String,
    pub unreadable: bool,
    pub push: SavePush,
    /// What the save says of the set; `None` for an unreadable save.
    pub meta: Option<SetMeta>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LastCommit {
    pub message: String,
    pub at: i64,
}

/// The open set's head commit, with whether the hub has it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct HeadCommit {
    pub message: String,
    pub at: i64,
    pub push: SavePush,
}

impl From<&HeadCommit> for LastCommit {
    fn from(head: &HeadCommit) -> Self {
        LastCommit {
            message: head.message.clone(),
            at: head.at,
        }
    }
}

/// The set's cover on the hub: a path under `/static/`, and the accent the hub read from its pixels.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Artwork {
    pub asset_path: String,
    pub accent_hue: Option<f64>,
    pub accent_chroma: Option<f64>,
}

/// A track of the hub the set may be: `track` is its id as a decimal string.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TrackChoice {
    pub label: String,
    pub track: String,
}

/// "Which track is this?": the hub's tracks that read like the set, best first, and the title a new one would take.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackProposal {
    pub choices: Vec<TrackChoice>,
    pub new_track: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PushPhase {
    Idle,
    Pushing,
    Waiting,
    Failed,
}

/// How far the current push burst is: the repos pushed of the repos wanted since the hub was last caught up.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct PushProgress {
    pub done: usize,
    pub total: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PushState {
    pub state: PushPhase,
    pub pending: usize,
    pub message: Option<String>,
    /// Set while `state` is `pushing`.
    pub progress: Option<PushProgress>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ScriptPhase {
    /// The DAW has no install of the script, and it can be installed.
    NotInstalled,
    Installed,
    Connected,
    /// The DAW is not installed on this computer, so the script has nowhere to go.
    LiveNotFound,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ScriptState {
    pub state: ScriptPhase,
    /// The Live version that said hello while `connected`.
    pub live: Option<String>,
    /// The folder the script is installed in; `None` while it is not installed.
    pub path: Option<String>,
}

/// Summary of a paused merge or rebase conflict on a tracked repo, shown on [`RepoRow`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PausedConflict {
    pub mode: MergeMode,
    pub set: String,
    pub target_branch: String,
    pub source_branch: String,
    pub resolved: usize,
    pub total: usize,
}

/// A failed project bind recorded for a tracked repo so the panel can offer one-click retry or another project.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FailedBind {
    pub project: String,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoRow {
    pub path: String,
    pub name: String,
    pub unreachable: Option<String>,
    pub busy: bool,
    pub last_commit: Option<LastCommit>,
    pub last_active_at: Option<i64>,
    pub web_path: Option<String>,
    pub paused_conflict: Option<PausedConflict>,
    /// True when the repo is bound to a hub repo on the currently signed-in instance.
    pub bound: bool,
    /// Set when the last attempt to bind this repo to a hub project failed.
    pub failed_bind: Option<FailedBind>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct HubProject {
    pub id: i64,
    pub name: String,
}

/// Whether the hub projects for an adopt offer are still loading, loaded, or failed to load.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AdoptProjectsState {
    Loading,
    Ready,
    Failed,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdoptOffer {
    pub folder: String,
    pub set: String,
    pub name: String,
    pub set_count: usize,
    pub synced_by: Option<String>,
    pub projects: Vec<HubProject>,
    pub project_id: Option<i64>,
    pub projects_state: AdoptProjectsState,
    pub projects_error: Option<String>,
}

/// Where one set of an adopted folder stands: its first save is being recorded, or is recorded.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AdoptingState {
    Saving,
    Saved,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AdoptingSet {
    pub name: String,
    pub state: AdoptingState,
}

/// A folder the panel just adopted, while the first saves of its sets are recorded.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Adopting {
    pub folder: String,
    /// The folder's name.
    pub name: String,
    pub set_count: usize,
    pub sets: Vec<AdoptingSet>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Permissions {
    pub screen_recording: bool,
}

/// A file the producer said "Not a bounce" to, as settings lists it. The ledger remembers a file by its
/// fingerprint alone, so the name and the folder are known only while a render of the file is still in the ledger.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RememberedFile {
    pub fingerprint: String,
    pub name: Option<String>,
    pub folder: Option<String>,
}

#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LlmSettings {
    pub provider: dit_core::llm::LlmProvider,
    pub base_url: String,
    pub model: String,
    pub has_api_key: bool,
    pub ready: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    pub shortcut: Option<String>,
    pub shortcut_error: Option<String>,
    pub max_upload_mb: u64,
    pub watch_roots: Vec<String>,
    pub excluded: Vec<String>,
    pub autostart: bool,
    pub machine_name: String,
    pub cli_installed: Option<String>,
    /// What the render watcher never looks in, whatever the producer says (read-only).
    pub built_in_excluded: Vec<String>,
    /// The files marked "Not a bounce", each removable.
    pub rejected_files: Vec<RememberedFile>,
    /// The folders marked "Never here", each removable.
    pub never_here_folders: Vec<String>,
    /// The user's home folder, for `~/` shortening and naming the default watch scope.
    pub home: String,
    /// The running app version.
    pub app_version: String,
    /// Optional OpenAI-compatible LLM settings for generating commit messages.
    pub llm: LlmSettings,
}

/// A set of the hub the render could be a version of instead: the session it is on the hub and the set's name.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RenderSet {
    pub session_id: i64,
    pub name: String,
}

/// One render as the panel's card shows it: the daemon's card, and what only the app can add.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RenderCard {
    #[serde(flatten)]
    pub render: RenderEvent,
    /// How long the file that is (or would be) uploaded plays, in milliseconds.
    pub duration_ms: Option<u64>,
    /// The name of the set it was matched to.
    pub set: Option<String>,
    /// The other sets of the same repo that are sessions on the hub: the "Not this set" picker's choices.
    pub other_sets: Vec<RenderSet>,
    /// The hub path to open when the producer clicks an added bounce ("Open on web").
    pub web_path: Option<String>,
}

/// A `projammr://dit/checkout/<commit id>` link waiting for the restore screen, with what the hub says of the commit.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingRestore {
    pub commit_id: i64,
    /// The commit's message; `None` until the hub answers.
    pub message: Option<String>,
    /// The set (the hub's session name) the commit belongs to.
    pub set: Option<String>,
    /// The branch name the field starts with: `restore-` and the commit's first seven hex digits.
    pub branch: Option<String>,
    /// The hub repo's name, shown when the commit must be cloned onto this computer first.
    pub repo_name: Option<String>,
    /// The folder name `dit_core::remote::default_clone_dir` creates inside the chosen clone parent folder.
    pub clone_folder_name: Option<String>,
    /// Optional DAW identifier from the hub commit (`"ableton"`, etc.) for multi-DAW clone dispatch.
    pub daw: Option<String>,
    /// The hub project id holding this commit's repo.
    pub project_id: Option<i64>,
    /// True when the commit's repo isn't tracked on this computer yet and must be cloned into a chosen folder first.
    pub needs_clone: bool,
    /// Why this restore cannot go: the link is not the account's, the commit has no dit set, or the hub could not be
    /// asked.
    pub problem: Option<String>,
}

impl PendingRestore {
    /// A link just arrived: nothing is known of the commit yet.
    pub fn link(commit_id: i64) -> Self {
        PendingRestore {
            commit_id,
            message: None,
            set: None,
            branch: None,
            repo_name: None,
            clone_folder_name: None,
            daw: None,
            project_id: None,
            needs_clone: false,
            problem: None,
        }
    }
}

/// How far a restore is.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "state", rename_all = "kebab-case")]
pub enum RestoreState {
    Idle,
    /// The commit's objects are coming from the hub; `objects` have arrived.
    Fetching {
        objects: usize,
    },
    /// The objects are being stored and `file` written.
    Writing {
        file: String,
    },
    /// The new working file is written; `note` says why Live did not open it, when it did not.
    Opened {
        file: String,
        note: Option<String>,
    },
    /// The restore did not happen. `message` says why, without the name to try; `suggestion` is a free branch name
    /// for the field when the one asked for was taken; `existing` is the file that was in the way, when one was (the
    /// restore never overwrites it).
    Failed {
        message: String,
        suggestion: Option<String>,
        existing: Option<String>,
        /// Whether `existing` matches the set currently open in the DAW (canonicalized in Rust).
        #[serde(rename = "existingOpenInDaw", default)]
        existing_open_in_daw: bool,
    },
}

/// Whether a newer release is on offer, and how far taking it is.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "state", rename_all = "kebab-case")]
pub enum UpdateState {
    /// Nothing newer than this app, or no update feed at all (a development build has none).
    None,
    /// `version` is out; the menu offers it.
    Available { version: String },
    /// `version` is being downloaded, then waits for the app to be idle before it installs and relaunches.
    Installing { version: String },
    /// `version` could not be taken; `message` is the line the menu shows, and the offer stands to be tried again.
    Failed { version: String, message: String },
}

/// How the backfill run stands while one exists: the menu's second line under "Bring in projects…".
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "state", rename_all = "lowercase")]
pub enum BackfillState {
    /// A run goes, started by the window or by `dit backfill`.
    Running,
    /// A run stopped with folders still to do: paused, or left by a quit or a crash. The window shows "Resume".
    Paused,
}

/// Whether the paused conflict state comes from a merge or a rebase.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MergeMode {
    Merge,
    Rebase,
}

/// Which commit a paused rebase is currently replaying (1-based).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RebaseStepSnapshot {
    pub current: usize,
    pub total: usize,
}

/// Active `.dit/MERGE_STATE` or `.dit/REBASE_STATE` awaiting track conflict picks in the panel.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MergeConflictSnapshot {
    pub mode: MergeMode,
    pub repo: String,
    pub set: String,
    pub target_branch: String,
    pub source_branch: String,
    pub target_file: String,
    pub target_open_in_live: bool,
    pub conflicts: Vec<TrackConflict>,
    pub picks: BTreeMap<String, TrackPick>,
    pub step: Option<RebaseStepSnapshot>,
}

/// The hub's commits of the open set's branch that this computer lacks.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Incoming {
    pub count: usize,
    /// The machine the newest came from, when the hub says.
    pub machine: Option<String>,
    /// This computer has commits the hub lacks too, so getting them combines the two.
    pub diverged: bool,
    /// Set while they are being brought here.
    pub step: Option<SyncStep>,
}

/// How far bringing the hub's commits here has got.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SyncStep {
    Fetching,
    Writing,
}

/// The whole of what the panel shows. The reducer owns it; the panel derives its screen from it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub host: Host,
    pub auth: Auth,
    pub machine: Machine,
    pub connection: Connection,
    pub bar_title: String,
    pub live: bool,
    pub open: Option<OpenSet>,
    /// Active branches of the open set (`main` first, then alphabetically); empty when no tracked set is open.
    pub branches: Vec<BranchRow>,
    pub saves: Vec<SaveRow>,
    pub last_commit: Option<HeadCommit>,
    pub time_since_commit: Option<u64>,
    pub first_commit: bool,
    pub head_meta: Option<SetMeta>,
    pub latest_meta: Option<SetMeta>,
    pub clauses: Vec<Clause>,
    pub tracks_changed: Vec<String>,
    pub live_tracks: Option<Vec<StructureTrack>>,
    pub draft: String,
    pub artwork: Option<Artwork>,
    pub track_proposal: Option<TrackProposal>,
    /// Detected set renames waiting for the producer to accept or decline.
    pub rename_proposals: Vec<RenameProposal>,
    pub push: PushState,
    pub incoming: Option<Incoming>,
    pub script: ScriptState,
    pub repos: Vec<RepoRow>,
    pub adopt_offer: Option<AdoptOffer>,
    pub renders: Vec<RenderCard>,
    pub permissions: Permissions,
    pub settings: Settings,
    pub notices: Vec<String>,
    pub pending_restore: Option<PendingRestore>,
    pub restore: RestoreState,
    /// The folder just adopted, while the first saves of its sets are recorded.
    pub adopting: Option<Adopting>,
    pub update: UpdateState,
    /// The backfill run, `None` with no run or once every folder has finished.
    pub backfill: Option<BackfillState>,
    /// Active merge or rebase paused on track conflicts (`.dit/MERGE_STATE` or `.dit/REBASE_STATE`).
    pub merge: Option<MergeConflictSnapshot>,
}

impl Snapshot {
    /// Whether nothing the app does is half done, so it may be replaced and relaunched: no push is in flight or about
    /// to start, no backfill runs (a paused one counts as idle: it resumes from its state file), no restore is
    /// fetching or writing, no adopt is recording first saves, and no bounce upload is in flight. A repo that is
    /// `waiting` (the hub is out of reach) or `failed` has nothing in flight, and the relaunch derives its pushes
    /// again.
    pub fn is_idle(&self) -> bool {
        if self.backfill == Some(BackfillState::Running) {
            return false;
        }
        if matches!(
            self.restore,
            RestoreState::Fetching { .. } | RestoreState::Writing { .. }
        ) {
            return false;
        }
        if self.adopting.is_some() {
            return false;
        }
        if self
            .renders
            .iter()
            .any(|card| card.render.state == RenderState::Uploading)
        {
            return false;
        }
        match self.push.state {
            PushPhase::Pushing => false,
            PushPhase::Idle => self.push.pending == 0,
            PushPhase::Waiting | PushPhase::Failed => true,
        }
    }

    /// The bar's reading of this snapshot.
    pub fn bar_state(&self) -> BarState<'_> {
        let failed =
            if self.push.state == PushPhase::Failed || self.connection == Connection::Refused {
                self.push.pending.max(1)
            } else {
                0
            };
        let offline = if failed == 0
            && (self.push.state == PushPhase::Waiting || self.connection == Connection::Offline)
        {
            self.push.pending.max(1)
        } else {
            0
        };
        BarState {
            signed_in: self.auth.state == AuthState::SignedIn,
            live: self.live,
            set: self.open.as_ref().map(|open| open.name.as_str()),
            saves: self.saves.len(),
            branch: self.open.as_ref().and_then(|open| open.branch.as_deref()),
            renders: waiting_renders(
                &self
                    .renders
                    .iter()
                    .map(|card| card.render.clone())
                    .collect::<Vec<_>>(),
            ),
            pushing: self.push.state == PushPhase::Pushing,
            failed,
            offline,
        }
    }

    /// The bar's title. A push in flight is the progress arc on the icon, not a glyph in the title.
    pub fn title(&self) -> String {
        bar_title(&BarState {
            pushing: false,
            ..self.bar_state()
        })
    }

    /// The title in words, which still says a push is in flight.
    pub fn label(&self) -> String {
        bar_label(&self.bar_state())
    }

    /// The nothing-yet snapshot a launch starts from.
    pub fn empty(settings: Settings) -> Snapshot {
        Snapshot {
            host: Host::current(),
            auth: Auth {
                state: AuthState::SignedOut,
                host: None,
                pending: None,
            },
            machine: Machine {
                name: None,
                refused: None,
            },
            connection: Connection::NoHub,
            bar_title: String::new(),
            live: false,
            open: None,
            branches: Vec::new(),
            saves: Vec::new(),
            last_commit: None,
            time_since_commit: None,
            first_commit: false,
            head_meta: None,
            latest_meta: None,
            clauses: Vec::new(),
            tracks_changed: Vec::new(),
            live_tracks: None,
            draft: String::new(),
            artwork: None,
            track_proposal: None,
            rename_proposals: Vec::new(),
            incoming: None,
            push: PushState {
                state: PushPhase::Idle,
                pending: 0,
                message: None,
                progress: None,
            },
            script: ScriptState {
                state: ScriptPhase::NotInstalled,
                live: None,
                path: None,
            },
            repos: Vec::new(),
            adopt_offer: None,
            renders: Vec::new(),
            permissions: Permissions {
                screen_recording: false,
            },
            settings,
            notices: Vec::new(),
            pending_restore: None,
            restore: RestoreState::Idle,
            adopting: None,
            update: UpdateState::None,
            backfill: None,
            merge: None,
        }
    }
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use dit_core::remote::UserConfig;

    use super::*;
    use crate::core::{Host as CoreHost, settings_of};

    const FIXTURE: &str = include_str!("../../fixtures/snapshot.json");

    #[test]
    fn the_fixture_the_web_asserts_round_trips_through_the_rust_type() {
        let wanted: serde_json::Value = serde_json::from_str(FIXTURE).unwrap();
        let snapshot: Snapshot = serde_json::from_value(wanted.clone()).unwrap();
        assert_eq!(snapshot.host.platform, Platform::Macos);
        assert_eq!(serde_json::to_value(&snapshot).unwrap(), wanted);
    }

    #[test]
    fn platform_serializes_lowercase_and_empty_snapshot_carries_current_host() {
        assert_eq!(
            serde_json::to_value(Platform::Macos).unwrap(),
            serde_json::json!("macos")
        );
        assert_eq!(
            serde_json::to_value(Platform::Windows).unwrap(),
            serde_json::json!("windows")
        );
        assert_eq!(
            serde_json::to_value(Platform::Linux).unwrap(),
            serde_json::json!("linux")
        );
        let settings = settings_of(&UserConfig::default(), Path::new("/"), &CoreHost::default());
        let snapshot = Snapshot::empty(settings);
        assert_eq!(snapshot.host, Host::current());
        assert_eq!(snapshot.host.platform, Platform::current());
    }

    fn pushing(state: PushPhase, pending: usize) -> Snapshot {
        let settings = settings_of(&UserConfig::default(), Path::new("/"), &CoreHost::default());
        let mut snapshot = Snapshot::empty(settings);
        snapshot.push.state = state;
        snapshot.push.pending = pending;
        snapshot
    }

    #[test]
    fn a_push_in_flight_or_about_to_start_is_not_idle() {
        assert!(pushing(PushPhase::Idle, 0).is_idle());
        assert!(!pushing(PushPhase::Idle, 2).is_idle());
        assert!(!pushing(PushPhase::Pushing, 1).is_idle());
    }

    #[test]
    fn a_push_that_waits_for_the_hub_or_failed_holds_nothing() {
        assert!(pushing(PushPhase::Waiting, 1).is_idle());
        assert!(pushing(PushPhase::Failed, 1).is_idle());
    }

    #[test]
    fn a_backfill_that_runs_is_not_idle_and_one_that_is_paused_is() {
        let mut snapshot = pushing(PushPhase::Idle, 0);
        snapshot.backfill = Some(BackfillState::Running);
        assert!(!snapshot.is_idle());
        snapshot.backfill = Some(BackfillState::Paused);
        assert!(snapshot.is_idle());
        snapshot.backfill = None;
        assert!(snapshot.is_idle());
    }

    #[test]
    fn an_active_restore_is_not_idle_while_opened_failed_and_idle_are() {
        let mut snapshot = pushing(PushPhase::Idle, 0);
        snapshot.restore = RestoreState::Fetching { objects: 3 };
        assert!(!snapshot.is_idle());
        snapshot.restore = RestoreState::Writing {
            file: "/music/Song @restore.als".to_string(),
        };
        assert!(!snapshot.is_idle());
        snapshot.restore = RestoreState::Opened {
            file: "/music/Song @restore.als".to_string(),
            note: None,
        };
        assert!(snapshot.is_idle());
        snapshot.restore = RestoreState::Failed {
            message: "branch exists".to_string(),
            suggestion: None,
            existing: None,
            existing_open_in_daw: false,
        };
        assert!(snapshot.is_idle());
        snapshot.restore = RestoreState::Idle;
        assert!(snapshot.is_idle());
    }

    #[test]
    fn an_active_adopt_or_uploading_render_is_not_idle() {
        let mut snapshot = pushing(PushPhase::Idle, 0);
        snapshot.adopting = Some(Adopting {
            folder: "/music/Song Project".to_string(),
            name: "Song Project".to_string(),
            set_count: 1,
            sets: vec![AdoptingSet {
                name: "Song".to_string(),
                state: AdoptingState::Saving,
            }],
        });
        assert!(!snapshot.is_idle());
        snapshot.adopting = None;
        assert!(snapshot.is_idle());

        let render = |state: RenderState| RenderCard {
            render: RenderEvent {
                id: 1,
                name: "mix.wav".to_string(),
                state,
                files: Vec::new(),
                batch: None,
                uploaded_file: None,
                pair_note: None,
                progress: None,
                score: None,
                reasons: Vec::new(),
                bounced_after_ms: None,
                reason_kinds: Default::default(),
                session_id: None,
                message: None,
            },
            duration_ms: None,
            set: None,
            other_sets: Vec::new(),
            web_path: None,
        };

        snapshot.renders = vec![render(RenderState::Uploading)];
        assert!(!snapshot.is_idle());
        snapshot.renders = vec![
            render(RenderState::Proposed),
            render(RenderState::QueuedOffline),
            render(RenderState::Added),
        ];
        assert!(snapshot.is_idle());
    }
}
