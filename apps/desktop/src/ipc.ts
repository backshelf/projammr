/**
 * What the dit app's Rust side tells the panel, and what the panel can ask of it. Written by hand, and held to the
 * Rust types by `fixtures/snapshot.json`: a test on each side reads that file, so a field changed in one place and
 * not the other fails a test, not a user.
 */

import type { DeepDiff, DeepTrackDiff } from "@workspace/session-diff";

import type { BackfillCommands } from "./backfill-ipc";
import { detectPlatform } from "./platform";

/** The `dit://state` event's name; its payload is a whole {@link Snapshot}. */
export const STATE_EVENT = "dit://state";

/**
 * The URL of a hub image in the app's `dit-art` scheme: Rust fetches `/static/<assetPath>` from the hub with the
 * sign-in's token, which never reaches the webview. `assetPath` is the path after `/static/`; `width`, when given,
 * asks the hub for that resized variant. On Windows WebView2, custom URI schemes are routed through
 * `http://<scheme>.localhost/`; on macOS and Linux they use `<scheme>://localhost/`. The response allows any origin,
 * so a canvas may read the pixels of an image loaded with `crossOrigin="anonymous"`. A failure of any kind is a 404
 * with no body.
 */
export function artUrl(
  assetPath: string,
  width?: number,
  platform: Platform = detectPlatform()
): string {
  const path = assetPath
    .replace(/^\/+/, "")
    .split("/")
    .map(encodeURIComponent)
    .join("/");
  const query = width === undefined ? "" : `?w=${width}`;
  const origin =
    platform === "windows" ? "http://dit-art.localhost" : "dit-art://localhost";
  return `${origin}/static/${path}${query}`;
}

/** The host operating system running the dit app. */
export type Platform = "macos" | "windows" | "linux";

/** Host facts supplied by the Rust side so the panel adapts shortcuts, copy, and OS-specific controls. */
export type Host = { platform: Platform };

export type AuthState =
  /** No sign-in stored. */
  | "signed-out"
  /** The device grant is waiting on the person; `pending` says what to enter. */
  | "signing-in"
  | "signed-in"
  /** The hub refused the stored sign-in. */
  | "revoked"
  /** The OS credential store would not give the token up. */
  | "keychain-locked";

export type Auth = {
  state: AuthState;
  /** The hub the machine signs in to; null before one is chosen. */
  host: string | null;
  /** While `signing-in`: the code and address of the grant. */
  pending: { userCode: string; verificationUri: string } | null;
};

export type Machine = {
  /** The name this machine beats as; null until it is registered. */
  name: string | null;
  /** The name the hub refused (another of the account's machines has it); null when none was refused. */
  refused: string | null;
};

/** Why nothing reaches the hub, when nothing does. */
export type Connection = "online" | "offline" | "no-hub" | "refused";

export type OpenTrack = {
  id: number;
  title: string;
};

/** Why the open set is not tracked by dit (`OpenSet.repo` is null). */
export type UntrackedSet =
  | { kind: "project-folder"; folder: string; name: string }
  | { kind: "pending-first-save"; repo: string; name: string }
  | { kind: "nested-in-repo"; repo: string; name: string }
  | { kind: "outside-project" };

export type OpenSet = {
  /** The set file's path. */
  path: string;
  /** The file's name without its extension: what the panel calls the set. */
  name: string;
  /** The tracked repo folder it is in; null when dit tracks none there. */
  repo: string | null;
  branch: string | null;
  /** Which witness named it: the script, Live's log, its window title or the newest save. */
  signal: "script" | "log" | "title" | "saves";
  /** The set's page on the instance, for `open_web`; null until a push has made the set a session there. */
  webPath: string | null;
  /** The track the set's hub session is linked to; null when unassigned. */
  track: OpenTrack | null;
  /** Why the set is not tracked when `repo` is null; null when tracked. */
  untracked: UntrackedSet | null;
};

/** One active branch of the open set, for the masthead's branch picker. */
export type BranchRow = {
  name: string;
  /** Absolute path to this branch's working file. */
  file: string;
  saveCount: number;
  /** True when the branch has uncommitted changes since its head commit (or saves with no commit yet). */
  workingChanged: boolean;
};

/** A detected set rename awaiting confirmation: a tracked main set vanished and a structurally similar untracked set appeared. */
export type RenameProposal = {
  repo: string;
  oldSetId: string;
  oldFile: string;
  newFile: string;
  /** Display stem of the vanished set file. */
  oldName: string;
  /** Display stem of the new set file. */
  newName: string;
  /** Structural similarity score in [0, 1]. */
  confidence: number;
};

/** A track of a set, as the DAW reports it: `diffStructure` and the skyline take this shape. */
export type StructureTrack = {
  kind: "audio" | "midi" | "return" | "group" | "master" | "other";
  name: string;
  /** The device names on the track, in chain order. */
  devices: string[];
  /** The DAW's own id for the track; present with a track that can sit in a group. */
  id?: number;
  /** The id of the group track that holds this one. */
  groupId?: number;
  color?: string;
};

export type SetStructure = {
  tracks: StructureTrack[];
  clips?: { audio: number; midi: number };
  scenes?: number;
  plugins?: Record<string, { host: string; manufacturer?: string }>;
  truncated?: boolean;
};

/** What a save says of its set: the shape `diffStructure`, `diffSaves` and `SetSkyline` read (`SaveMeta`). */
export type SetMeta = {
  tempo: string | null;
  timeSignature: string | null;
  rootNote: string | null;
  scale: string | null;
  tracksCount: number | null;
  scenesCount: number | null;
  dawVersion: string | null;
  samplePaths: string[] | null;
  structure: SetStructure | null;
};

export type PushDot = "pending" | "pushing" | "pushed";

export type SaveRow = {
  /** The save's object id. */
  id: string;
  /** Epoch milliseconds the file was saved. */
  at: number;
  file: string;
  unreadable: boolean;
  push: PushDot;
  /** What the save says of the set; null for an unreadable save. */
  meta: SetMeta | null;
};

export type LastCommit = { message: string; at: number };

/** The open set's head commit, which also says whether the hub has it. */
export type HeadCommit = LastCommit & { push: PushDot };

/** One part of the suggested commit message (`dit-core`'s `summary_clauses`, the cli's own wording). */
export type Clause = {
  kind:
    | "tracks"
    | "rename"
    | "devices"
    | "tempo"
    | "timeSignature"
    | "key"
    | "clips"
    | "scenes"
    | "samples"
    | "dawVersion"
    | "section"
    | "sampleBytes"
    | "more"
    | "initial";
  text: string;
};

/** The set's cover on the hub: a path under `/static/`, for `artUrl`, and the accent its pixels give. */
export type Artwork = {
  assetPath: string;
  accentHue: number | null;
  accentChroma: number | null;
};

/** A track the hub holds that the set may be. `track` is its id as a decimal string, for `propose_track`. */
export type TrackChoice = { label: string; track: string };

/** "Which track is this?": the hub's tracks whose titles match the set's name or its folder's, best first. */
export type TrackProposal = {
  choices: TrackChoice[];
  /** The title a new track would have: the folder's name without " Project". Pass `"new"` as the `track`. */
  newTrack: string;
};

/** A `propose_track` `track` that makes a new track titled {@link TrackProposal.newTrack}. */
export const NEW_TRACK = "new";

/** How far the current push burst is: the repos pushed of the repos wanted since the hub was last caught up. */
export type PushProgress = { done: number; total: number };

export type PushState = {
  state: "idle" | "pushing" | "waiting" | "failed";
  /** Repos with something waiting to be pushed. */
  pending: number;
  /** The hub's words for `waiting` and `failed`. */
  message: string | null;
  /** Set while `state` is `pushing`. */
  progress: PushProgress | null;
};

export type ScriptState = {
  /** `live-not-found`: Live is not installed on this computer, so the script has nowhere to go. */
  state: "not-installed" | "installed" | "connected" | "live-not-found";
  /** The Live version that said hello while `connected`. */
  live: string | null;
  /** The folder the script is installed in; null while it is not installed. */
  path: string | null;
};

export type Incoming = {
  count: number;
  /** The machine the newest came from, when the hub says. */
  machine: string | null;
  /** This computer has commits the hub lacks too, so getting them combines the two. */
  diverged: boolean;
  /** Set while they are being brought here. */
  step: "fetching" | "writing" | null;
};

/** Summary of a paused merge or rebase conflict on a tracked repo, shown on {@link RepoRow}. */
export type PausedConflict = {
  mode: MergeMode;
  set: string;
  targetBranch: string;
  sourceBranch: string;
  resolved: number;
  total: number;
};

/** A failed project bind recorded for a tracked repo so the panel can offer one-click retry or another project. */
export type FailedBind = {
  project: string;
  message: string;
};

export type RepoRow = {
  path: string;
  name: string;
  /** Set when the folder could not be opened: moved, deleted, a drive not mounted. */
  unreachable: string | null;
  /** Another writer holds the repo's lock: "waiting for repo". */
  busy: boolean;
  /** The repo's newest commit; null when it has none. */
  lastCommit: LastCommit | null;
  /** Epoch milliseconds of the repo's newest save or commit; null when it has neither. */
  lastActiveAt: number | null;
  /** The repo's page on the instance, for `open_web`; null until a push has bound it. */
  webPath: string | null;
  /** Summary of a paused conflict in this repo waiting for track version choices; null when idle. */
  pausedConflict: PausedConflict | null;
  /** True when the repo is bound to a hub repo on the currently signed-in instance. */
  bound: boolean;
  /** Set when the last attempt to bind this repo to a hub project failed. */
  failedBind: FailedBind | null;
};

/** A hub project a tracked folder can be added to. */
export type HubProject = { id: number; name: string };

/** Whether the hub projects for an adopt offer are still loading, loaded, or failed to load. */
export type AdoptProjectsState = "loading" | "ready" | "failed";

export type AdoptOffer = {
  folder: string;
  set: string;
  /** The folder's name. */
  name: string;
  /** How many sets of the DAW the folder holds. */
  setCount: number;
  /** The sync service the folder sits in ("Dropbox", "iCloud Drive"), null when it is in none. */
  syncedBy: string | null;
  /** The projects of the signed-in account; empty while loading, when none exist, or after a fetch failure. */
  projects: HubProject[];
  /** The project last tracked into; null when none was, or it is gone. */
  projectId: number | null;
  /** Explicit load status of `projects` from `/me/projects`. */
  projectsState: AdoptProjectsState;
  /** Why `/me/projects` failed when `projectsState` is `"failed"`; null otherwise. */
  projectsError: string | null;
};

/** Where one set of an adopted folder stands: its first save is being recorded, or is recorded. */
export type AdoptingSet = { name: string; state: "saving" | "saved" };

/** A folder the person just chose to track, while the first saves of its sets are recorded. */
export type Adopting = {
  folder: string;
  /** The folder's name. */
  name: string;
  setCount: number;
  /** The sets found in the folder, each saving until its first save lands. */
  sets: AdoptingSet[];
};

export type Permissions = { screenRecording: boolean };

export type LlmProvider = "off" | "openrouter" | "gemini" | "local" | "custom";

export type LlmSettings = {
  provider: LlmProvider;
  /** Custom OpenAI-compatible base URL override; empty uses the provider preset. */
  baseUrl: string;
  /** Custom model identifier override; empty uses the provider preset. */
  model: string;
  /** Whether an API key is stored in the OS keyring; the key itself never reaches the webview. */
  hasApiKey: boolean;
  /** Whether the configured provider has everything required (URL, model, and key if required) to generate. */
  ready: boolean;
};

export type Settings = {
  /** The accelerator that shows the panel, e.g. "Alt+Shift+D"; null when none is set. */
  shortcut: string | null;
  /** Why `shortcut` is not registered (another app holds it); null when it is, or when none is set. */
  shortcutError: string | null;
  maxUploadMb: number;
  watchRoots: string[];
  excluded: string[];
  /** Whether the app starts at login: the OS's login item, read each time. */
  autostart: boolean;
  /** The configured machine name; the computer's name until one is chosen. */
  machineName: string;
  /** Where `dit` is installed on the PATH once it points at this app's cli; null before. */
  cliInstalled: string | null;
  /** What the render watcher never looks in, whatever the person says: names and kinds of name. Read-only. */
  builtInExcluded: string[];
  /** Files marked "Not a bounce", each removable (`forget_rejection`). The name and folder are known only while the
   * ledger still holds a render of the file. */
  rejectedFiles: RememberedFile[];
  /** Folders marked "Never here", each removable (`forget_never_here`). */
  neverHereFolders: string[];
  /** The user's home folder, for `~/` shortening and naming the default watch scope. */
  home: string;
  /** The running app version. */
  appVersion: string;
  /** Optional OpenAI-compatible LLM settings for generating commit messages. */
  llm: LlmSettings;
};

/** A file the person said "Not a bounce" to; the ledger remembers it by `fingerprint`. */
export type RememberedFile = {
  fingerprint: string;
  name: string | null;
  folder: string | null;
};

/**
 * Where a render stands: `waiting` is the minute it is held before a card (no card is shown for it), `proposed` asks
 * for a decision, `uploading` has progress, `queued-offline` waits for the hub, `added` is a version of its track,
 * `over-limit` has no file under the size limit. A rejected render has no card.
 */
export type RenderState =
  | "waiting"
  | "proposed"
  | "uploading"
  | "queued-offline"
  | "added"
  | "over-limit";

/** One file of a render: an absolute path and its size in bytes. */
export type RenderFile = { path: string; size: number };

/** How much of the uploaded file the hub has received. */
export type RenderProgress = { sent: number; total: number };

/** A set of the same repo, as a hub session, that a render could be added to instead ("Not this set"). */
export type RenderSet = { sessionId: number; name: string };

/** The kinds of reason a card words, in the order it words them: "named like the set · in its folder · 4 min after your last save". */
export type ReasonKinds = {
  named: boolean;
  inFolder: boolean;
  nearSave: boolean;
};

/** One render as its card shows it. `id` is the engine's number: it comes back to `accept_render`/`reject_render`. */
export type RenderCard = {
  id: number;
  /** The stem the files share. */
  name: string;
  state: RenderState;
  files: RenderFile[];
  /** How many renders it was proposed with when it is one of a batch. */
  batch: number | null;
  /** The index in `files` of the file that is, or was, uploaded. */
  uploadedFile: number | null;
  /** What a pair of formats comes to, e.g. `Mix.mp3 + Mix.wav: will upload Mix.wav`; null for one file. */
  pairNote: string | null;
  /** Present while `state` is `uploading`. */
  progress: RenderProgress | null;
  /** How sure the engine is it is a version of the session's track, 0 to 1. */
  score: number | null;
  /** Why, as sentences. */
  reasons: string[];
  /** The hub session it is proposed for. */
  sessionId: number | null;
  /** What the state alone does not say: why it is not added yet, or the hub's words. */
  message: string | null;
  /** How long the file that is (or would be) uploaded plays, in milliseconds. */
  durationMs: number | null;
  /** The name of the set it matched. */
  set: string | null;
  /** The other sets of the same repo that are sessions on the hub, by name. */
  otherSets: RenderSet[];
  /** Path on the hub to open an added bounce's track or session; null when unknown. */
  webPath: string | null;
  /**
   * How long after the set's nearest save the file was written, in milliseconds; negative when it was before. Null when
   * the engine does not say.
   */
  bouncedAfterMs: number | null;
  /** Why it was offered, by kind. All false when the engine does not say. */
  reasonKinds: ReasonKinds;
};

/**
 * The restore screen's link: what the hub says of the commit. `message`, `set` and `branch` are null until the hub
 * answers; `problem` says why the restore cannot go (the link is not the account's, the set is not tracked here, the
 * hub could not be asked). It stays set through every `restore` state until `cancel_restore`.
 */
export type PendingRestore = {
  commitId: number;
  message: string | null;
  set: string | null;
  /** `restore-` and the commit's first seven hex digits: what the branch field starts with. */
  branch: string | null;
  /** The hub repo's name, shown when cloning onto this computer first. */
  repoName: string | null;
  /** The folder name Rust's `default_clone_dir` creates inside the chosen clone parent folder. */
  cloneFolderName: string | null;
  /** Optional DAW identifier from the hub commit (`"ableton"`, etc.). */
  daw: string | null;
  /** The hub project id holding this commit's repo. */
  projectId: number | null;
  /** True when the commit's repo isn't tracked on this computer yet and must be cloned into a chosen folder first. */
  needsClone: boolean;
  problem: string | null;
};

/** How far a restore is. `opened.note` says why the DAW did not open the file, when it did not. */
export type RestoreState =
  | { state: "idle" }
  | { state: "fetching"; objects: number }
  | { state: "writing"; file: string }
  | { state: "opened"; file: string; note: string | null }
  /**
   * The restore did not happen. `message` says why, without a name to try. `suggestion` is a free branch name the
   * field can take ("Use restore-a1b2c3d-2"); `existing` is the absolute path of the file that was in the way (the
   * restore never overwrites it), null when a branch of that name was the clash instead. `existingOpenInDaw` is
   * derived by Rust using canonicalized path matching.
   */
  | {
      state: "failed";
      message: string;
      suggestion: string | null;
      existing: string | null;
      existingOpenInDaw?: boolean;
    };

/**
 * Whether a newer release is on offer, and how far taking it is. `failed.message` is the line the menu shows under
 * the offer, which stands to be tried again.
 */
export type UpdateState =
  | { state: "none" }
  | { state: "available"; version: string }
  | { state: "installing"; version: string }
  | { state: "failed"; version: string; message: string };

/**
 * How the backfill run stands, while there is one to say: `running` while it goes (the window's or the cli's), `paused`
 * when it stopped with folders still to do (paused, quit, left by a crash), which the window shows with "Resume".
 */
export type BackfillStanding = { state: "running" | "paused" };

/** Whether the paused conflict state comes from a merge or a rebase. */
export type MergeMode = "merge" | "rebase";

/** Which side of a conflicting track the producer picked. */
export type TrackPick = "ours" | "theirs";

/** One branch's summary of a conflicting track (`dit_core::merge::TrackSideSummary`). */
export type TrackSideSummary = {
  name: string;
  kind: string;
  devices: string[];
  color?: string;
  deleted: boolean;
};

/** One track conflict awaiting a resolution pick (`dit_core::merge::TrackConflict`). */
export type TrackConflict = {
  key: string;
  trackId?: number;
  name: string;
  kind: string;
  ours: TrackSideSummary;
  theirs: TrackSideSummary;
  oursDiff?: DeepTrackDiff;
  theirsDiff?: DeepTrackDiff;
};

/** 1-based step counter for an active rebase paused on a commit conflict. */
export type RebaseStepSnapshot = {
  current: number;
  total: number;
};

/** Active `.dit/MERGE_STATE` or `.dit/REBASE_STATE` awaiting track conflict picks in the panel. */
export type MergeConflictSnapshot = {
  mode: MergeMode;
  repo: string;
  set: string;
  targetBranch: string;
  sourceBranch: string;
  targetFile: string;
  targetOpenInLive: boolean;
  conflicts: TrackConflict[];
  picks: Record<string, TrackPick>;
  step: RebaseStepSnapshot | null;
};

/** The whole of what the panel shows. The Rust side owns it; the panel derives its screen from it. */
export type Snapshot = {
  host: Host;
  auth: Auth;
  machine: Machine;
  connection: Connection;
  /** The bar item's title, from the same formatter the bar uses. */
  barTitle: string;
  /** Whether the DAW is running. */
  live: boolean;
  open: OpenSet | null;
  /** Active branches of the open set (`main` first, then alphabetically); empty when no tracked set is open. */
  branches: BranchRow[];
  /** Saves since the set's last commit, newest first. */
  saves: SaveRow[];
  /** The open set's head commit; null before the first commit. */
  lastCommit: HeadCommit | null;
  /** Seconds in the open set since its last commit; null when none is counted. */
  timeSinceCommit: number | null;
  /** Whether the set has no commit of the user's yet: the first commit is the one that names it. */
  firstCommit: boolean;
  /** The head commit's save meta: what the skyline is compared against. Null before the first commit. */
  headMeta: SetMeta | null;
  /** The newest save's meta, else the head's: what the set is now. Null when neither has one. */
  latestMeta: SetMeta | null;
  /** The suggested message's parts, head to newest save; empty when nothing changed or the set has no head. */
  clauses: Clause[];
  /** Names of the tracks whose content changed since the head, by part digest: lit even with their devices alone. */
  tracksChanged: string[];
  /** The tracks of the script's latest `tracks` message for the open set; null when it has said none. */
  liveTracks: StructureTrack[] | null;
  /** The commit box's text for the open set, kept in the app until it is committed. */
  draft: string;
  /** The set's cover on the hub; null with no track or no art. */
  artwork: Artwork | null;
  /** Set while the open set's session on the hub has no track and the set has no commit of the user's. */
  trackProposal: TrackProposal | null;
  /** Detected set renames waiting for the producer to accept or decline. */
  renameProposals: RenameProposal[];
  push: PushState;
  /** The hub's commits of the open set's branch that this computer lacks; null when there are none, or unknown. */
  incoming: Incoming | null;
  script: ScriptState;
  repos: RepoRow[];
  adoptOffer: AdoptOffer | null;
  /** Every render that is not rejected (and, of the added ones, only the last few of this run), oldest first. */
  renders: RenderCard[];
  permissions: Permissions;
  settings: Settings;
  /** One-line notices the panel shows until they pass (a refused machine name, a file that stayed torn). */
  notices: string[];
  /** A `projammr://dit/checkout/<commit id>` link waiting for the restore screen. */
  pendingRestore: PendingRestore | null;
  /** How far the restore the link names is. */
  restore: RestoreState;
  /** The folder just adopted, while the first saves of its sets are recorded; null otherwise. */
  adopting: Adopting | null;
  /** The newer release the menu offers; `none` in a build without an update feed. */
  update: UpdateState;
  /** The backfill run: the menu's second line under "Bring in projects…". Null with no run, or once every folder is
   * finished. */
  backfill: BackfillStanding | null;
  /** Active merge or rebase paused on track conflicts; null when idle. */
  merge: MergeConflictSnapshot | null;
};

/** The value type each writable `set_setting` key expects. */
export type SettingValues = Pick<
  Settings,
  | "shortcut"
  | "maxUploadMb"
  | "watchRoots"
  | "excluded"
  | "autostart"
  | "machineName"
> & {
  llmProvider: LlmProvider;
  llmBaseUrl: string;
  llmModel: string;
};

/** The settings the panel may write through `set_setting`; the rest of {@link Settings} are read-only host facts. */
export type WritableSettingKey = keyof SettingValues;

/** A typed `{ key, value }` pair for `set_setting`, tying each writable key to its own value type. */
export type SettingChange = {
  [K in WritableSettingKey]: { key: K; value: SettingValues[K] };
}[WritableSettingKey];

/** The commands the panel invokes, with their argument objects. Each answers `void` or rejects with a message. */
export type Commands = {
  get_snapshot: { args: undefined; result: Snapshot };
  /** Computes the local offline deep diff (head commit save -> latest save) for the currently open set. */
  get_deep_diff: { args: undefined; result: DeepDiff | null };
  sign_in: { args: { host: string | null }; result: void };
  cancel_sign_in: { args: undefined; result: void };
  sign_out: { args: undefined; result: void };
  retry_auth: { args: undefined; result: void };
  adopt: { args: { folder: string; projectId: number | null }; result: void };
  decline_folder: { args: { folder: string }; result: void };
  /** The menu's "Track a folder…": the adopt offer for a folder chosen with the folder picker, a declined one included. */
  track_folder: { args: { folder: string }; result: void };
  /** Resets the active adopt offer's project list to `loading` and re-fetches `/me/projects`. */
  refresh_offer_projects: { args: undefined; result: void };
  /** Stops tracking `path` in `repos.toml` and stops watching it without touching `.dit` or project files. */
  untrack_repo: { args: { path: string }; result: void };
  /** Validates that `newPath` is a readable `.dit` repo, replaces `oldPath` in `repos.toml`, and updates watching. */
  relocate_repo: { args: { oldPath: string; newPath: string }; result: void };
  /** Lists the signed-in account's hub projects from `/me/projects` for inline repo linking. */
  list_hub_projects: { args: undefined; result: HubProject[] };
  /** Pushes and binds an existing reachable repo to `project` on the hub. */
  bind_repo: { args: { path: string; project: string }; result: void };
  commit: { args: { set: string; message: string }; result: void };
  /** Re-queues pending, waiting, and failed repositories in the push queue immediately. */
  retry_push: { args: undefined; result: void };
  /** Brings the hub's commits of the open set's branch here; progress and the outcome arrive in the snapshot. */
  get_latest: { args: undefined; result: void };
  set_draft: { args: { set: string; message: string }; result: void };
  /** Asks the configured LLM to summarize the changes waiting on `set` into a single-line commit message. */
  generate_commit_message: { args: { set: string }; result: string };
  /** Stores or clears (`key: null`) the LLM API key in the OS keyring. */
  set_llm_api_key: { args: { key: string | null }; result: void };
  /** Verifies the configured LLM endpoint, model, and API key with a minimal request. */
  test_llm: { args: undefined; result: void };
  /** `track` is a {@link TrackChoice}'s `track`, or {@link NEW_TRACK}; it links the set's session to that track on the hub. */
  propose_track: { args: { set: string; track: string }; result: void };
  /** Adds the render as a version of its set's track; `session` (a {@link RenderSet}'s `sessionId`) adds it to that
   * set's track instead: "Not this set". */
  accept_render: {
    args: { id: number; session?: number | null };
    result: void;
  };
  /** Turns the render down: "Not a bounce", or "Never here" for its folder too. There is no per-set rejection. */
  reject_render: {
    args: { id: number; mode: "not-a-bounce" | "never-here" };
    result: void;
  };
  /** Writes the commit as a new branch and opens it in the DAW; `restore` in the snapshot follows it. Rejects with the
   * core's refusal of a bad name, or of a link that cannot be restored. Pass `destination` when `needsClone` is true. */
  restore: {
    args: { commitId: number; name: string; destination?: string | null };
    result: void;
  };
  /** The core's refusal of a branch name, as the field shows it while typed; resolves for a name it takes. */
  validate_branch_name: { args: { name: string }; result: void };
  /** Creates a new branch of the open set from its current head (or latest save). */
  create_branch: { args: { set: string; name: string }; result: void };
  /** Opens another branch of the open set in Live; refuses when Live currently has the set open. */
  switch_branch: { args: { set: string; branch: string }; result: void };
  /** Starts merging `branch` into the open set's current branch. */
  start_merge: { args: { branch: string }; result: void };
  /** Starts rebasing the open set's current branch onto `branch`. */
  start_rebase: { args: { branch: string }; result: void };
  /** Opens a repo's paused conflict in the panel on demand (e.g. from the Repos screen). */
  open_merge_conflict: { args: { repo: string }; result: void };
  /** Leaves an explicitly opened paused conflict screen without aborting the conflict. */
  close_merge_conflict: { args: undefined; result: void };
  /** Records an `ours` or `theirs` pick for one conflicting track in the active merge or rebase. */
  pick_merge_conflict: {
    args: { key: string; pick: TrackPick };
    result: void;
  };
  /** Completes the active merge or advances the active rebase; refuses cleanly if Live has the target file open. */
  continue_merge: { args: undefined; result: void };
  /** Aborts the active merge or rebase cleanly. */
  abort_merge: { args: undefined; result: void };
  /** Confirms a detected set rename, preserving lineage locally and on the hub. */
  accept_rename: {
    args: { repo: string; oldSetId: string; newFile: string };
    result: void;
  };
  /** Declines a detected set rename, marking the old hub session missing and tracking the new file fresh. */
  decline_rename: {
    args: { repo: string; oldSetId: string; newFile: string };
    result: void;
  };
  forget_rejection: { args: { fingerprint: string }; result: void };
  forget_never_here: { args: { folder: string }; result: void };
  set_setting: { args: SettingChange; result: void };
  install_script: { args: undefined; result: void };
  install_cli: { args: undefined; result: void };
  request_screen_recording: { args: undefined; result: void };
  open_web: { args: { path: string | null }; result: void };
  /** The menu's and the first-run "Bring in projects…": opens the backfill window, or brings it forward. */
  open_backfill: BackfillCommands["open_backfill"];
  /** The menu's "Update to <version>": downloads the offered release, waits for the app to be idle, installs it and
   * relaunches; `update` in the snapshot follows. Rejects in a build that has no update feed. */
  install_update: { args: undefined; result: void };
  hide_panel: { args: undefined; result: void };
  /** Suppresses panel auto-hide while the native folder picker is open, and restores focus when it closes. */
  set_picking_folder: { args: { picking: boolean }; result: void };
  quit: { args: undefined; result: void };
  resize_panel: { args: { height: number }; result: void };
  /** Lets the webview play this audio file (under a tracked repo or the home folder) through `convertFileSrc`. */
  allow_media: { args: { path: string }; result: void };
  /** Closes the restore screen: lets the link go. A restore that is already running cannot be stopped; it finishes,
   * writes its branch, and the DAW is not asked to open it. */
  cancel_restore: { args: undefined; result: void };
};
