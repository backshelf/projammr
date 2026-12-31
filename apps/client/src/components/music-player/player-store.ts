import { clampEqBandPatch } from "@/components/lab/eq-bands";
import { labHasChanges } from "@/components/lab/lab-view-model";
import {
  DEFAULT_FRAME_MS,
  startFrameLoop,
} from "@/components/music-player/frame-loop";
import {
  type AudioEngine,
  type AudioEngineEvents,
  type CompareStatus,
  type LabSource,
  type LabStatus,
  silentEngine,
} from "@/components/music-player/player-engine";
import {
  DEFAULT_PLAYER_INITIAL,
  type PlayerInitial,
  type PlayerPolicy,
} from "@/components/music-player/player-initial";
import {
  DEFAULT_SEEK_OFFSET_SECONDS,
  mediaSession,
  setMediaActionHandler,
  setMediaPlaybackState,
  syncMediaPositionState,
  updateMediaMetadata,
} from "@/components/music-player/player-media-session";
import { createMetadataLoader } from "@/components/music-player/player-metadata";
import { compareOffsetSeconds } from "@/components/music-player/audible-side";
import * as Q from "@/components/music-player/player-queue";
import {
  browserStorage,
  keptPosition,
  PlayerPrefs,
  type PlayerStorage,
  playerWriters,
  queueToStored,
  readStoredPosition,
  readStoredQueue,
  readStoredSettings,
  type StoredQueueEntry,
} from "@/components/music-player/player-storage";
import { resolveStoredQueue } from "@/components/music-player/queue-restore";
import {
  MusicPlayerOwnerType,
  MusicPlayerTrack,
  RepeatMode,
  sameMusic,
  trackLabel,
  type QueueOrigin,
} from "@/components/music-player/types";
import { bounceName } from "@/lib/dsp/bounce-name";
import type {
  bounce as runBounceRender,
  BounceAs,
  BounceDeps,
  BounceUploadInput,
  uploadBounce as runBounceUpload,
} from "@/lib/dsp/bounce";
import { createBrowserEngine } from "@/lib/dsp/browser-engine";
import { LabUnavailable } from "@/lib/dsp/lab-error";
import {
  type Auditions,
  type CompSettings,
  type EqBand,
  type LabLoudness,
  type LabSettings,
  labWanted,
  type MatchEqSelection,
  elementRate,
  heardLab,
  labAlters,
  playbackSpeed,
  type ReverbSettings,
  type SpeedPitchMode,
} from "@/lib/dsp/lab-settings";
import type { PlayerSide } from "@/lib/dsp/processor-protocol";
import { clientGetTrackAudioDiff } from "@/lib/client-api";
import { clampToRange, labSettingsFrom } from "@/lib/policies/lab";
import type { ProjectTargetResolver } from "@/components/music-player/project-target";
import type { QueueEnd } from "@/lib/policies/playback";
import type { LoudnessHop } from "@workspace/dsp/analysis";
import type { TrackAudioDiff } from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";
import { isCoarsePointer } from "@workspace/ui/hooks/use-coarse-pointer";
import { mediaProxyUrl } from "@/lib/utils";

const nextRepeat: Record<RepeatMode, RepeatMode> = {
  off: "all",
  all: "one",
  one: "off",
};

const clamp = (v: number, min: number, max: number) =>
  Math.max(min, Math.min(max, v));

export type CompareState = {
  b: MusicPlayerTrack;
  active: "a" | "b";
  matched: boolean;
  /**
   * Whether this comparison plays on the elements directly rather than the
   * Lab — a coarse pointer's path, chosen when it starts, never Web Audio,
   * and never loudness-matched because there is no gain stage to ramp.
   * `AudioCompareControls` reads this to show the unmatched label instead of
   * the match toggle, and `LabView` reads it to hide every Lab-only
   * affordance while it runs.
   */
  unmatched: boolean;
  /**
   * `preparing` until the Lab plays both sources and the pair's alignment
   * has settled, `ready` once a swap lands on the same musical moment, and
   * `unavailable` when the Lab could not hold both. An unmatched comparison
   * has nothing to wait on and goes straight to `ready`.
   */
  phase: CompareStatus["phase"];
  /** Why the comparison is unavailable, written for the listener. */
  reason: string | null;
  /** Whether retrying the comparison may succeed (e.g. a transient download error). */
  retryable: boolean;
  /**
   * The pair's diff, per second of the A side: its change map and summary
   * for the change strip, and the offset B plays at. Null while it loads, and
   * when the server has none (a version not yet analysed).
   */
  diff: TrackAudioDiff | null;
};

/** The Lab as the player shows it: what is set, and where the engine is with it. */
export type LabState = {
  settings: LabSettings;
  phase: LabStatus["phase"];
  /** Preparing progress, 0..1. */
  fraction: number;
  /** Why the Lab is unavailable, written for the listener. */
  reason: string | null;
  /** Whether retrying the Lab may succeed (e.g. a transient download error). */
  retryable: boolean;
  source: LabSource;
  /** The listener keeps the Lab engaged with everything at its default. */
  pinned: boolean;
  /** Temporarily bypasses all Lab processing without losing the tuned settings. */
  bypass: boolean;
  /** The normalise target the playing track is heard at: its project's, else the policy's. */
  targetLufs: number;
};

/**
 * A bounce's lifecycle, from local render and download through optional upload
 * as a track attachment. Kept outside {@link LabState} rather than nested in
 * it: every checkpoint replaces this on its own, so a reader of the Lab's
 * settings and phase (`useLab`) never re-renders over a bounce in progress,
 * and only `useBounce` does.
 */
export type BounceState =
  | { phase: "rendering"; fraction: number }
  | { phase: "encoding" }
  | { phase: "downloaded"; name: string; canUpload: boolean }
  | { phase: "uploading"; fraction: number }
  | { phase: "done"; assetId: number; name: string; version: number | null }
  | { phase: "failed"; reason: string; canUpload?: boolean };

/** Why the current asset's audio would not load; `message` is for logs and tests. */
type LoadError = { assetId: number; message: string };

/** Stands in for a media error the browser gave no message for. */
const LOAD_ERROR_FALLBACK = "The audio failed to load";

/** How early a crossfade timer may fire and still start the crossfade. */
const CROSSFADE_EARLY_SECONDS = 0.05;

/** Less of the track left than this, and it ends rather than crossfading. */
const MIN_OVERLAP_SECONDS = 0.05;

/** How far the playhead moves before the kept position is written again. */
const POSITION_STEP_SECONDS = 5;

/**
 * Something the player did to the queue that the listener should be told
 * about, and be able to take back where it lost them anything. `undo` puts
 * the queue back as it was, playing only if it was playing.
 */
export type PlayerNotice =
  | { kind: "queued"; count: number; title: string; next: boolean }
  | { kind: "cleared"; count: number; undo: () => void }
  | { kind: "replaced"; count: number; undo: () => void }
  | { kind: "closed"; undo: () => void };

export type PlayerSnapshot = {
  current: MusicPlayerTrack | null;
  upcoming: Q.QueueEntry[];
  /** The collection the queue was played from, or null for any other queue. */
  origin: QueueOrigin | null;
  isPlaying: boolean;
  duration: number;
  /**
   * The current asset's load failure, or null: cleared when its metadata
   * arrives, when another asset loads, and by `retry`. Never set for an asset
   * that is no longer current.
   */
  loadError: LoadError | null;
  prefs: PlayerPrefs;
  /** Whether the volume pref reaches the output, or iOS owns the volume. */
  volumeControllable: boolean;
  /** The A/B comparison in progress, if any. `current` always stays the A track. */
  compare: CompareState | null;
  /**
   * The engine's analyser once a surface has asked for analysis and the graph
   * came up, for the now-playing scope. In the snapshot because the graph is
   * built on request rather than with the player, so a reader that mounts
   * before the request has to be told when the node arrives.
   */
  analyser: AnalyserNode | null;
  /**
   * Whether playback currently runs through Web Audio rather than the
   * elements' own output — the fact a coarse pointer costs a locked phone
   * its playback, and the reason `useSideFrames` and `LavaField` have
   * anything to read. True while the Lab is live, and once the elements'
   * graph is built.
   */
  routed: boolean;
  lab: LabState;
  /** A bounce's lifecycle, or null while none has run since the track loaded. */
  bounce: BounceState | null;
  /**
   * How far a preparing comparison has got, 0..1 in hundredths. A sibling of
   * `compare` rather than a field of it, so progress re-renders only its own
   * reader (`useCompareProgress`), not every reader of the comparison.
   */
  compareProgress: number;
};

/**
 * Gains that bring two sources to the quieter one's integrated loudness.
 * Attenuates the louder source rather than boosting the quieter one, since
 * boosting risks clipping.
 */
export function matchGains(
  lufsA: number | null | undefined,
  lufsB: number | null | undefined
): [number, number] {
  if (lufsA == null || lufsB == null) return [1, 1];
  const delta = lufsA - lufsB; // positive: A is louder
  const attenuate = Math.min(1, Math.pow(10, -Math.abs(delta) / 20));
  return delta > 0 ? [attenuate, 1] : [1, attenuate];
}

/** The reason a failed bounce shows the listener. */
function bounceFailureReason(error: unknown): string {
  if (error instanceof LabUnavailable) return error.reason;
  if (error instanceof Error) return error.message;
  return "The bounce failed";
}

export type LabUpdateOptions = {
  /** Coalesce `syncPositionState` and `publish` to once per animation frame while dragging. */
  coalesce?: boolean;
};

export type PlayerActions = {
  /**
   * Plays `items` from `startIndex` in place of the queue, which came from
   * `origin` when they are a collection's. Another version of the track
   * already playing takes its place in the queue instead. A queue the
   * listener built by hand is lost here, so a notice offers it back.
   */
  playNow: (
    items: MusicPlayerTrack[],
    startIndex?: number,
    origin?: QueueOrigin | null
  ) => void;
  /**
   * Queues the rest of `items`, a collection the playing track is one of,
   * after that track, without interrupting it.
   */
  playRest: (items: MusicPlayerTrack[], origin: QueueOrigin) => void;
  /**
   * Play `item` from `position` seconds, however far its source has got: the
   * queue keeps its other tracks when `item` is the one playing or another
   * version of it, and is replaced by `item` alone when it is not. A
   * `position` past the end of the source seeks to the start instead. While
   * a comparison plays `item`, it is a seek and the comparison carries on.
   */
  playAt: (item: MusicPlayerTrack, position: number) => void;
  /**
   * Put `item` at `position` seconds without playing it, for a link to a
   * moment. Whatever else is playing plays on, and `item` is then left alone.
   * The queue keeps its tracks: `item` goes in after the one that was current.
   */
  cue: (item: MusicPlayerTrack, position: number) => void;
  enqueue: (items: MusicPlayerTrack[]) => void;
  playNext: (items: MusicPlayerTrack[]) => void;
  next: () => void;
  prev: () => void;
  seek: (position: number) => void;
  jump: (qIndex: number) => void;
  remove: (qIndex: number) => void;
  /** Takes everything these rows own out of the queue: they have been deleted. */
  removeOwned: (
    ownerType: MusicPlayerOwnerType,
    ownerIds: readonly number[]
  ) => void;
  move: (fromQIndex: number, toQIndex: number) => void;
  /** Drops what is queued after the playing track, which plays on. */
  clearUpcoming: () => void;
  /** Stops and unloads everything, which puts the player away. */
  close: () => void;
  play: () => void;
  pause: () => void;
  togglePlay: () => void;
  /**
   * Reloads the current source after a load failure and plays it from the
   * start. A no-op while `loadError` is null, so a second call before the
   * reload settles does nothing.
   */
  retry: () => void;
  /** Retries preparing the Lab after a retryable failure, preserving all DSP settings. */
  retryLab: () => void;
  /** Retries preparing an A/B comparison after a retryable failure. */
  retryCompare: () => void;
  toggleShuffle: () => void;
  cycleRepeat: () => void;
  setVolume: (volume: number) => void;
  toggleMute: () => void;
  setLabMode: (mode: SpeedPitchMode) => void;
  /** Speed, clamped to the Lab policy's speed range. */
  setSpeed: (speed: number, options?: LabUpdateOptions) => void;
  /** Pitch in semitones, clamped to the Lab policy's pitch range. */
  setPitch: (semitones: number, options?: LabUpdateOptions) => void;
  setEqBand: (
    index: number,
    patch: Partial<EqBand>,
    options?: LabUpdateOptions
  ) => void;
  /** A 31-band match-EQ curve in dB, or null for the parametric bands. */
  setEqCurve: (gains: number[] | null) => void;
  setComp: (patch: Partial<CompSettings>, options?: LabUpdateOptions) => void;
  setReverb: (
    patch: Partial<ReverbSettings>,
    options?: LabUpdateOptions
  ) => void;
  setEqOn: (on: boolean) => void;
  setAudition: (patch: Partial<Auditions>) => void;
  /** Flushes any coalesced Lab publish and position-state sync synchronously. */
  flushLab: () => void;
  /** Keeps the Lab engaged with every setting at its default. */
  pinLab: (on: boolean) => void;
  /** Temporarily bypasses all Lab processing without losing the tuned settings. */
  setLabBypass: (bypass: boolean) => void;
  /** Every Lab setting back to its default. */
  resetLab: () => void;
  /**
   * Asks for the Web Audio analysis graph, for a surface the listener has
   * opened that reads the audio itself — the now-playing scope and its meters.
   * Playback runs off the audio element until this is called, which is what
   * lets a phone carry on with the screen off; routing gives that up for the
   * rest of the session, so only a surface actually on screen should ask.
   */
  requestAnalysis: () => void;
  /** Starts an A/B comparison against `current`, loudness-matched by default. */
  startCompare: (b: MusicPlayerTrack) => void;
  /** Swaps which of the two compared tracks reaches the output. */
  swapCompare: () => void;
  /**
   * Renders the current source through the Lab's chain at the listener's
   * settings, encodes it to 24-bit FLAC and downloads it to this device,
   * reporting each phase through the snapshot's `bounce`. A no-op without a
   * track loaded.
   */
  bounce: () => void;
  /**
   * Uploads the last downloaded bounce and attaches it to the current track.
   * A no-op without a downloaded bounce for a track in a project, or while a
   * bounce or upload is already running.
   */
  uploadBounce: (as: BounceAs) => void;
  /** Toggles loudness matching between the two compared tracks. */
  setCompareMatched: (on: boolean) => void;
  /**
   * Ends the comparison, leaving the audible side playing where it is: B,
   * when it was heard, becomes the current track in A's place.
   */
  endCompare: () => void;
};

type LoudnessListener = (side: PlayerSide, frame: LoudnessHop) => void;

type SpectrumListener = (side: PlayerSide, db: Float32Array) => void;

type GrListener = (db: number) => void;

type NoticeListener = (notice: PlayerNotice) => void;

export type PlayerStore = {
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => PlayerSnapshot;
  getServerSnapshot: () => PlayerSnapshot;
  subscribeProgress: (listener: (seconds: number) => void) => () => void;
  getProgress: () => number;
  /**
   * Live loudness frames from the engine's meters, one call per frame per
   * source (about 100 a second each). Deliberately not React state: readers
   * write the DOM from their own frame loop.
   */
  subscribeLoudness: (listener: LoudnessListener) => () => void;
  /**
   * Live spectrum frames from the engine's meters, one call per hop per
   * source (about twelve a second per source). Deliberately not React state:
   * readers write the DOM from their own frame loop.
   */
  subscribeSpectrum: (listener: SpectrumListener) => () => void;
  /**
   * The Lab compressor's live gain reduction, in dB, about every 10 ms while
   * it runs. Deliberately not React state, like the loudness and spectrum
   * frames: the rack's meter writes the DOM from its own frame loop.
   */
  subscribeGr: (listener: GrListener) => () => void;
  /** What the player did to the queue, for the shell to say and offer to undo. */
  subscribeNotices: (listener: NoticeListener) => () => void;
  actions: PlayerActions;
  /**
   * The rules the store plays by from now on. Prefs and Lab settings are
   * live state and stay as they are; only the rules change.
   */
  setPolicy: (policy: PlayerPolicy) => void;
  /**
   * Brings back the queue a previous page load kept, where the playback
   * policy keeps the queue: each entry fetched afresh, the ones that no
   * longer resolve dropped, paused on the entry that was current (or the
   * next one left) as far in as it had got. Nothing is kept until this has
   * run, a queue the listener has started by the time the entries resolve
   * is left alone, and one that could not be read at all stays kept for the
   * next load. Runs once per store; a second call does nothing.
   */
  restoreQueue: () => void;
  /** Writes what is still waiting to be kept, for a page about to go away. */
  keepNow: () => void;
  bindMediaSession: () => () => void;
  destroy: () => void;
};

/**
 * The snapshot a server render and hydration read: nothing loaded, and the
 * prefs and Lab settings `initial` starts from. A browser with nothing stored
 * builds exactly this as its first client snapshot, so hydration settles
 * where it started.
 */
function snapshotFrom(initial: PlayerInitial): PlayerSnapshot {
  return {
    current: null,
    upcoming: [],
    origin: null,
    isPlaying: false,
    duration: 0,
    loadError: null,
    prefs: initial.prefs,
    volumeControllable: silentEngine.volumeControllable,
    compare: null,
    analyser: null,
    routed: silentEngine.routed,
    lab: {
      settings: initial.lab,
      phase: "off",
      fraction: 0,
      reason: null,
      retryable: false,
      source: "original",
      pinned: false,
      bypass: false,
      targetLufs: initial.policy.lab.normaliseTargetLufs,
    },
    bounce: null,
    compareProgress: 0,
  };
}

export type PlayerStoreOptions = {
  /** Builds the engine; tests pass fakes, a browser gets the hybrid engine. */
  createEngine?: (events: AudioEngineEvents) => AudioEngine;
  /** Runs a bounce; tests pass a fake, a browser gets the real render pipeline. */
  runBounce?: typeof runBounceRender;
  /** Uploads a rendered bounce; tests pass a fake, a browser gets the real upload pipeline. */
  runUploadBounce?: typeof runBounceUpload;
  /** Builds the real dependencies a bounce runs against; tests pass fakes. */
  bounceDeps?: () => BounceDeps;
  /** Reads the diff between two versions, null without one; tests pass fakes. */
  fetchDiff?: (
    trackAudioId: number,
    otherId: number
  ) => Promise<TrackAudioDiff | null>;
  /**
   * What the store starts with and plays by: the shell's policies, or the
   * defaults.
   */
  initial?: PlayerInitial;
  /**
   * Answers the normalise target of the project a track belongs to, null where
   * it cannot. Without one, every track plays at the policy's target.
   */
  resolveProjectTarget?: ProjectTargetResolver;
  /**
   * Where the browser's live state is read from at construction and written
   * back to; null keeps nothing. `localStorage` in a browser by default.
   */
  persist?: PlayerStorage | null;
  /**
   * Fetches a kept queue's entries afresh, null for each one that is gone,
   * and rejects when they could not be read; tests pass fakes.
   */
  resolveQueue?: (
    entries: StoredQueueEntry[]
  ) => Promise<(MusicPlayerTrack | null)[]>;
};

async function fetchTrackAudioDiff(
  trackAudioId: number,
  otherId: number
): Promise<TrackAudioDiff | null> {
  const result = await clientGetTrackAudioDiff(trackAudioId, otherId);
  return result === null || isActionError(result) ? null : result;
}

export function createPlayerStore({
  createEngine = createBrowserEngine,
  runBounce,
  runUploadBounce,
  bounceDeps,
  fetchDiff = fetchTrackAudioDiff,
  initial = DEFAULT_PLAYER_INITIAL,
  resolveProjectTarget,
  persist = browserStorage(),
  resolveQueue = resolveStoredQueue,
}: PlayerStoreOptions = {}): PlayerStore {
  const serverSnapshot = snapshotFrom(initial);
  let policy = initial.policy;
  /** The normalise targets the projects of played tracks have answered with. */
  const projectTargets = new Map<number, number>();
  const stored = persist
    ? readStoredSettings(persist, initial, {
        rememberAuditions: policy.lab.rememberAuditions,
      })
    : initial;
  const save = playerWriters(persist);
  let queue = Q.empty;
  /** Whether the listener has added to or reordered the queue since it was played. */
  let byHand = false;
  let origin: QueueOrigin | null = null;
  /** The position last kept, so a playing track rewrites it only now and then. */
  let keptSeconds = 0;
  let prefs = stored.prefs;
  let lab: LabState = {
    ...serverSnapshot.lab,
    settings: stored.lab,
    // A sound shaped on an earlier visit waits to be asked for; the settings'
    // own defaults are the listener's standing choice, so those apply.
    bypass: labAlters(stored.lab) && labHasChanges(stored.lab, policy.lab),
  };
  /** The match-EQ curve last computed by MatchEq, kept across temporary bypasses. */
  let eqCurve: number[] | null = null;
  /** Whether the engine was last asked to engage rather than release. */
  let labEngaged = false;
  let releaseTimer: ReturnType<typeof setTimeout> | undefined;
  let isPlaying = false;
  let duration = 0;
  let loadError: LoadError | null = null;
  let progress = 0;
  let loadedSrc: string | null = null;
  let pendingSeek: number | null = null;
  let compare: CompareState | null = null;
  let compareProgress = 0;
  /** What a preparing comparison still waits on: the Lab, and the pair's diff. */
  let comparePending = { engine: false, diff: false };
  /** Bumped per comparison, so a diff read for an ended one is dropped. */
  let compareSeq = 0;
  let bounce: BounceState | null = null;
  /** The last downloaded bounce held in memory for opt-in upload on this track. */
  let bounced: Omit<BounceUploadInput, "as"> | null = null;
  /** Cancels a bounce or upload in flight when a new one starts or the track changes. */
  let bounceAbort: AbortController | null = null;
  /**
   * Whether `restoreQueue` has read what a previous load kept. Until it has,
   * nothing is written, so the empty queue a store starts with never
   * overwrites the one it is about to bring back.
   */
  let keptQueueRead = false;
  /** Whether the kept queue has been brought back, or there was none to bring. */
  let queueSettled = false;
  /** A moment asked for before then, so it joins that queue rather than replacing it. */
  let waitingCue: (() => void) | null = null;
  let destroyed = false;
  let mediaSessionBound = false;
  let nextTrackRegistered: boolean | null = null;
  /** Starts the crossfade out of the playing track, while one is due. */
  let crossfadeTimer: ReturnType<typeof setTimeout> | undefined;
  /**
   * The source the engine refused to crossfade out of: it plays to its end
   * and the next track loads then, as with no crossfade at all. The refusal
   * lasts for that play of the source; the next track adopted clears it.
   */
  let crossfadeRefused: string | null = null;
  /** The next source the engine was last told of, so it hears only changes. */
  let toldNext: string | null = null;

  const listeners = new Set<() => void>();
  const progressListeners = new Set<(seconds: number) => void>();
  const loudnessListeners = new Set<LoudnessListener>();
  const spectrumListeners = new Set<SpectrumListener>();
  const grListeners = new Set<GrListener>();
  const noticeListeners = new Set<NoticeListener>();

  // Derived values are rebuilt only when the queue is, so selector hooks can
  // compare them by identity and skip re-rendering on unrelated changes.
  let derivedFrom: Q.Queue | null = null;
  let derivedCurrent: MusicPlayerTrack | null = null;
  let derivedUpcoming: Q.QueueEntry[] = [];
  let snapshot: PlayerSnapshot = serverSnapshot;

  /** Keeps the queue as it now stands, where the playback policy keeps it. */
  function keepQueue() {
    if (keptQueueRead && policy.playback.persistQueue) {
      save.queue(queueToStored(queue, { byHand, origin }));
    }
  }

  /** Where playback is in the current track, or will be once its source is in. */
  const positionNow = () => pendingSeek ?? engine.time;

  /** Keeps how far the current track has got, where the queue is kept. */
  function keepPosition() {
    const current = Q.current(queue);
    if (!keptQueueRead || !policy.playback.persistQueue || !current) return;
    keptSeconds = positionNow();
    save.position({ assetId: current.asset.id, seconds: keptSeconds });
  }

  const notify = (notice: PlayerNotice) =>
    noticeListeners.forEach((listener) => listener(notice));

  /** The queue as it stands, to be put back by an undo. */
  const holdQueue = () => ({
    queue,
    byHand,
    origin,
    position: positionNow(),
    playing: isPlaying,
  });

  function putBack(held: ReturnType<typeof holdQueue>) {
    metadata.cancel();
    const track = Q.current(held.queue);
    const loaded =
      track !== null && mediaProxyUrl(track.asset.assetPath) === loadedSrc;
    if (isPlaying && !held.playing && !loaded) engine.pause();
    ({ queue, byHand, origin } = held);
    if (loaded) publish();
    else loadCurrent({ autoplay: held.playing, position: held.position });
    prefetchMetadata();
  }

  /**
   * Replaces the queue through `replace`, and offers back the one it
   * replaced when the listener had built it and some of it was still to come.
   */
  function replacing(replace: () => void) {
    const held = holdQueue();
    const lost = held.byHand ? Q.upcoming(held.queue).length : 0;
    replace();
    if (lost > 0) {
      notify({ kind: "replaced", count: lost, undo: () => putBack(held) });
    }
  }

  /** Settings actually sent to the audio graph: neutral when bypassed. */
  const effectiveSettings = () => heardLab(lab);
  const effectiveCurve = () => (lab.bypass ? null : eqCurve);

  /** Source seconds heard per wall second: the Lab's speed while it plays, the element's rate otherwise. */
  const heardRate = () =>
    lab.phase === "live"
      ? playbackSpeed(effectiveSettings())
      : elementRate(effectiveSettings());

  /**
   * The queue a crossfade would move to, and the track it starts, or null
   * where none happens: crossfade off, repeat-one, a comparison running,
   * nothing after the playing track, or the same file again next (repeat-all
   * over one track).
   */
  function crossfadeTarget() {
    if (policy.playback.crossfadeSeconds <= 0) return null;
    if (compare || prefs.repeat === "one") return null;
    const advanced = Q.forward(queue, prefs.repeat);
    const track = advanced ? Q.current(advanced) : null;
    if (!advanced || !track) return null;
    const src = mediaProxyUrl(track.asset.assetPath);
    if (src === loadedSrc) return null;
    return { queue: advanced, track, source: { src, assetId: track.asset.id } };
  }

  /**
   * Where in the playing track, in its own seconds, the crossfade out of it
   * starts: the crossfade's length before its end, heard at the playing
   * rate, and never before halfway, so a track shorter than two crossfades
   * is heard before it fades.
   */
  const crossfadeStart = () =>
    Math.max(
      duration - policy.playback.crossfadeSeconds * heardRate(),
      duration / 2
    );

  /**
   * Re-derives the crossfade from the store's state: tells the engine what
   * comes next when that changes, and keeps a timer on the playing track's
   * crossfade point while it plays. With no crossfade set there is nothing
   * to tell and nothing to arm, so the engine plays exactly as it would
   * without one.
   */
  function syncCrossfade() {
    const target = crossfadeTarget();
    const nextSrc = target?.source.src ?? null;
    if (nextSrc !== toldNext) {
      toldNext = nextSrc;
      engine.prepareNext(target?.source ?? null);
    }
    clearTimeout(crossfadeTimer);
    crossfadeTimer = undefined;
    if (!target || !isPlaying || crossfadeRefused === loadedSrc) return;
    if (!(duration > 0) || !Number.isFinite(duration)) return;
    const wait = ((crossfadeStart() - engine.time) / heardRate()) * 1000;
    crossfadeTimer = setTimeout(beginCrossfade, Math.max(0, wait));
  }

  /**
   * Starts the next track under the playing one. A timer that fired early
   * (the playhead stalled behind the wall clock) is set again instead; one
   * that fired too late to overlap anything leaves the track to end. The
   * overlap is the crossfade's length, or what is left of the track when
   * that is less. An engine that cannot overlap here refuses, and the track
   * plays to its end and cuts.
   */
  function beginCrossfade() {
    crossfadeTimer = undefined;
    const target = crossfadeTarget();
    if (!target || !isPlaying || !(duration > 0)) return;
    const rate = heardRate();
    const time = engine.time;
    if (time < crossfadeStart() - CROSSFADE_EARLY_SECONDS * rate) {
      return syncCrossfade();
    }
    const remaining = (duration - time) / rate;
    if (remaining < MIN_OVERLAP_SECONDS) return;
    const seconds = Math.min(policy.playback.crossfadeSeconds, remaining);
    if (!engine.crossfade(target.source, seconds)) {
      crossfadeRefused = loadedSrc;
      return;
    }
    queue = target.queue;
    pendingSeek = null;
    adoptTrack(target.track, target.source.src);
    setMediaMetadata();
    syncPositionState();
    publish();
  }

  /**
   * The state changed: the crossfade is re-derived from it, then every
   * reader is told.
   */
  function publish() {
    if (labPublishPending) {
      cancelLabPublish();
      syncPositionState();
    }
    if (derivedFrom !== queue) {
      if (queue.pos < 0) {
        byHand = false;
        origin = null;
      }
      derivedFrom = queue;
      derivedCurrent = Q.current(queue);
      derivedUpcoming = Q.upcoming(queue);
      keepQueue();
    }
    syncCrossfade();
    syncMediaSessionHandlers();
    const { targetLufs } = loudnessOf(derivedCurrent);
    if (lab.targetLufs !== targetLufs) lab = { ...lab, targetLufs };
    snapshot = {
      current: derivedCurrent,
      upcoming: derivedUpcoming,
      origin,
      isPlaying,
      duration,
      loadError,
      prefs,
      volumeControllable: engine.volumeControllable,
      compare,
      analyser: engine.analyser,
      routed: engine.routed,
      lab,
      bounce,
      compareProgress,
    };
    listeners.forEach((listener) => listener());
  }

  function updateBounce(next: BounceState | null) {
    bounce = next;
    publish();
  }

  function emitProgress(seconds: number) {
    progress = seconds;
    progressListeners.forEach((listener) => listener(seconds));
  }

  let stopLoop: (() => void) | null = null;

  function stopProgressLoop() {
    stopLoop?.();
    stopLoop = null;
  }

  function startProgressLoop() {
    if (stopLoop) return;
    stopLoop = startFrameLoop(
      () => {
        emitProgress(engine.time);
        if (Math.abs(progress - keptSeconds) >= POSITION_STEP_SECONDS) {
          keepPosition();
        }
      },
      { minFrameMs: DEFAULT_FRAME_MS }
    );
  }

  const engine: AudioEngine =
    typeof window === "undefined"
      ? silentEngine
      : createEngine({
          play: () => {
            isPlaying = true;
            setPlaybackState("playing");
            syncPositionState();
            startProgressLoop();
            publish();
          },
          pause: () => {
            isPlaying = false;
            setPlaybackState("paused");
            syncPositionState();
            stopProgressLoop();
            keepPosition();
            publish();
          },
          ended: () => advance({ auto: true }),
          error: (assetId, message) => {
            if (Q.current(queue)?.asset.id !== assetId) return;
            const next = message || LOAD_ERROR_FALLBACK;
            const known =
              loadError?.assetId === assetId && loadError.message === next;
            if (known && !isPlaying) return;
            // A source that fails after `play()` fires no `pause`: the element
            // stays unpaused with nothing to play, so the failure is the stop.
            if (isPlaying) {
              isPlaying = false;
              setPlaybackState("paused");
              syncPositionState();
              stopProgressLoop();
            }
            loadError = { assetId, message: next };
            publish();
          },
          duration: (seconds) => {
            duration = seconds;
            // Metadata for the current source is in, so it did load.
            if (seconds > 0) loadError = null;
            if (pendingSeek !== null) {
              const target = pendingSeek < seconds ? pendingSeek : 0;
              pendingSeek = null;
              engine.seek(target);
              emitProgress(target);
            }
            syncPositionState();
            publish();
          },
          loudness: (side, frame) =>
            loudnessListeners.forEach((listener) => listener(side, frame)),
          spectrum: (side, db) =>
            spectrumListeners.forEach((listener) => listener(side, db)),
          gr: (db) => grListeners.forEach((listener) => listener(db)),
          analysis: () => publish(),
          compareState: (status) => {
            if (!compare) return;
            if (status.phase === "preparing") {
              const fraction = Math.round(status.fraction * 100) / 100;
              const wasUnavailable = compare.phase === "unavailable";
              if (!wasUnavailable && fraction === compareProgress) return;
              if (wasUnavailable) {
                compare = {
                  ...compare,
                  phase: "preparing",
                  reason: null,
                  retryable: false,
                };
                comparePending = { ...comparePending, engine: true };
                syncLab();
              }
              compareProgress = fraction;
              publish();
              return;
            }
            if (status.phase === "unavailable") {
              compare = {
                ...compare,
                phase: "unavailable",
                reason: status.reason,
                retryable: status.retryable,
              };
              syncLab();
              publish();
              return;
            }
            comparePending = { ...comparePending, engine: false };
            settleCompare();
          },
          labState: (status) => {
            const fraction =
              status.phase === "preparing"
                ? Math.round(status.fraction * 100) / 100
                : status.phase === "live"
                  ? 1
                  : 0;
            const next: LabState = {
              ...lab,
              phase: status.phase,
              fraction,
              reason: status.phase === "unavailable" ? status.reason : null,
              retryable:
                status.phase === "unavailable" ? status.retryable : false,
              source: "source" in status ? status.source : lab.source,
            };
            if (
              next.phase === lab.phase &&
              next.fraction === lab.fraction &&
              next.reason === lab.reason &&
              next.retryable === lab.retryable &&
              next.source === lab.source
            ) {
              return;
            }
            lab = next;
            publish();
          },
        });

  engine.applyPrefs(prefs);
  engine.lab.set(effectiveSettings(), loudnessOf(null));
  syncLab();

  const metadata = createMetadataLoader((assetId, meta) => {
    queue = Q.withMetadata(queue, assetId, meta);
    const playing = Q.current(queue);
    if (playing?.asset.id === assetId) {
      setMediaMetadata();
      // The metadata is where a track built without its project learns it.
      resolveTargetOf(playing);
    }
    publish();
  });

  /**
   * What the lock-screen scrubber tracks. Browsers interpolate from the last
   * report, so this is called only when the timeline itself changes rather
   * than per frame. Reporting nothing is the only honest answer before a
   * duration arrives: the spec rejects a position past the end.
   */
  function syncPositionState() {
    syncMediaPositionState({
      duration,
      position: engine.time,
      playbackRate: playbackSpeed(effectiveSettings()),
    });
  }

  function setPlaybackState(state: MediaSessionPlaybackState) {
    setMediaPlaybackState(state);
  }

  function syncMediaSessionHandlers() {
    if (!mediaSessionBound) return;
    const session = mediaSession();
    if (!session) return;
    const hasNext = Q.forward(queue, prefs.repeat) !== null;
    if (hasNext === nextTrackRegistered) return;
    nextTrackRegistered = hasNext;
    setMediaActionHandler(session, "nexttrack", hasNext ? actions.next : null);
  }

  function setMediaMetadata() {
    updateMediaMetadata(Q.current(queue));
  }

  /**
   * What the Lab's `normalise` reads while `track` plays: the target of the
   * project the track belongs to once that has been read, the policy's until
   * then and for a track with no project.
   */
  function loudnessOf(track: MusicPlayerTrack | null): LabLoudness {
    const projectTarget =
      track?.projectId == null
        ? undefined
        : projectTargets.get(track.projectId);
    return {
      lufs: track?.trackAudio?.lufs ?? null,
      targetLufs: projectTarget ?? policy.lab.normaliseTargetLufs,
    };
  }

  /**
   * Reads the normalise target of `track`'s project, and re-applies the Lab's
   * loudness when it lands for a track that is still the playing one and
   * differs from the target it plays at.
   */
  function resolveTargetOf(track: MusicPlayerTrack | null) {
    const projectId = track?.projectId;
    if (!resolveProjectTarget || projectId == null) return;
    if (projectTargets.has(projectId)) return;
    void resolveProjectTarget(projectId).then((target) => {
      if (destroyed || target === null) return;
      const applied = loudnessOf(Q.current(queue)).targetLufs;
      projectTargets.set(projectId, target);
      const playing = Q.current(queue);
      if (playing?.projectId !== projectId || target === applied) return;
      engine.lab.set(effectiveSettings(), loudnessOf(playing));
      publish();
    });
  }

  /**
   * Whether a stored match-EQ reference no longer applies to `next`: `next`
   * is the reference version itself, or a version of another track. A
   * version switch within the reference's own track leaves it in place;
   * `MatchEqSync` recomputes the gains for whichever version plays.
   */
  function matchEqStale(
    next: MusicPlayerTrack | null,
    matchEq: MatchEqSelection | null
  ): boolean {
    if (matchEq == null || next == null) return false;
    return (
      next.trackAudio?.id === matchEq.audioId ||
      next.ownerType !== matchEq.ownerType ||
      next.ownerId !== matchEq.ownerId
    );
  }

  /**
   * The single funnel from a queue change to the audio element. Reloading is
   * keyed on the resolved source, so actions that leave the playing track alone
   * (reordering, enqueuing behind it, metadata arriving) cost nothing. A
   * `position` asks for the track to start there, whichever of the three states
   * the source is in: new, loading, or loaded.
   */
  function loadCurrent({
    autoplay,
    position = null,
  }: {
    autoplay: boolean;
    position?: number | null;
  }) {
    const track = Q.current(queue);
    const src = track ? mediaProxyUrl(track.asset.assetPath) : null;

    // A seek within the loaded source leaves a comparison that is listening to
    // side A alone, as a plain seek does. Anything else ends it: a new source,
    // a queue change, or a seek while side B is the one being heard.
    const seekInPlace = src === loadedSrc && position !== null;
    if (compare && !(seekInPlace && compare.active === "a")) {
      const endOn = compareEngine(compare);
      clearCompare();
      endOn.end("a");
      syncLab();
    }

    if (src !== loadedSrc) {
      // A new load: only this call's position applies to it, so one left over
      // from a load that never finished cannot seek the wrong track.
      pendingSeek = position;
      adoptTrack(track, src);
      if (track && src) {
        const source = { src, assetId: track.asset.id };
        if (!autoplay && position === null) {
          engine.load(source, { defer: true });
        } else {
          engine.load(source);
        }
      } else {
        engine.stop();
      }
      setMediaMetadata();
    } else if (position !== null) {
      if (duration > 0) {
        // Loaded: no `duration` event is coming, so seek now.
        const target = position < duration ? position : 0;
        engine.seek(target);
        emitProgress(target);
      } else {
        // The same source is still loading; the `duration` callback applies it.
        pendingSeek = position;
      }
    }
    if (autoplay && src) engine.play();
    syncPositionState();
    publish();
  }

  /**
   * Resets what belongs to the loaded track for `track` at `src`: a bounce
   * in flight, a match-EQ reference that no longer applies, the duration,
   * the progress, the Lab's loudness figure and the source the engine
   * refused to crossfade out of. The caller loads the engine.
   */
  function adoptTrack(track: MusicPlayerTrack | null, src: string | null) {
    bounceAbort?.abort();
    bounceAbort = null;
    bounced = null;
    bounce = null;
    if (matchEqStale(track, lab.settings.auditions.matchEq)) {
      const settings = {
        ...lab.settings,
        auditions: { ...lab.settings.auditions, matchEq: null },
      };
      lab = { ...lab, settings };
      save.lab(settings);
      eqCurve = null;
      engine.lab.setEqCurve(null);
      syncLab();
    }
    loadedSrc = src;
    crossfadeRefused = null;
    duration = 0;
    loadError = null;
    emitProgress(0);
    engine.lab.set(effectiveSettings(), loudnessOf(track));
    resolveTargetOf(track);
  }

  function clearCompare() {
    compareSeq += 1;
    compare = null;
    compareProgress = 0;
    comparePending = { engine: false, diff: false };
  }

  /** Marks a preparing comparison ready once nothing is pending. */
  function settleCompare() {
    if (!compare || compare.phase !== "preparing") return;
    if (comparePending.engine || comparePending.diff) return;
    compare = { ...compare, phase: "ready" };
    compareProgress = 1;
    publish();
  }

  /** Which engine plays a comparison: the elements alone when unmatched, else the Lab. */
  const compareEngine = (state: Pick<CompareState, "unmatched">) =>
    state.unmatched ? engine.compare : engine.lab.compare;

  /** Sends the comparison's audible side and loudness-matched gains to the engine. */
  function routeCompare() {
    if (!compare) return;
    const [a, b] = compare.matched
      ? matchGains(
          Q.current(queue)?.trackAudio?.lufs,
          compare.b.trackAudio?.lufs
        )
      : [1, 1];
    compareEngine(compare).route(compare.active, { a, b });
  }

  function prefetchMetadata() {
    const playing = Q.current(queue);
    metadata.prefetch([
      ...(playing ? [playing] : []),
      ...Q.upcoming(queue).map((entry) => entry.track),
      ...queue.tracks,
    ]);
  }

  function updatePrefs(changes: Partial<PlayerPrefs>) {
    prefs = { ...prefs, ...changes };
    engine.applyPrefs(prefs);
    save.prefs(prefs);
    publish();
  }

  /**
   * Applies the engagement rule: engage at once when the Lab is wanted;
   * otherwise release only once nothing has wanted the Lab for the Lab
   * policy's release delay, so flicking an audition off and on, or ending a
   * comparison, does not bounce between engines — and never, once engaged,
   * where the policy keeps the Lab engaged. An unmatched comparison
   * overrides the rule entirely rather than feeding into it: it plays on the
   * elements, never the Lab, so neither a pinned Lab nor a Lab-needing
   * setting may re-engage one while it runs, and any release this forces is
   * immediate rather than on the usual delay.
   */
  function syncLab() {
    if (compare?.unmatched) {
      clearTimeout(releaseTimer);
      releaseTimer = undefined;
      if (labEngaged) {
        labEngaged = false;
        engine.lab.release();
      }
      return;
    }
    const wanted = labWanted({
      settings: effectiveSettings(),
      pinned: lab.pinned && !lab.bypass,
      comparing: compare !== null && compare.phase !== "unavailable",
    });
    if (wanted) {
      clearTimeout(releaseTimer);
      releaseTimer = undefined;
      labEngaged = true;
      engine.lab.engage();
      return;
    }
    if (!labEngaged) return;
    if (policy.lab.keepEngaged) {
      clearTimeout(releaseTimer);
      releaseTimer = undefined;
      return;
    }
    releaseTimer ??= setTimeout(() => {
      releaseTimer = undefined;
      labEngaged = false;
      engine.lab.release();
    }, policy.lab.releaseDelayMs);
  }

  function updateLab(changes: Partial<Omit<LabState, "settings">>) {
    lab = { ...lab, ...changes };
    syncLab();
    publish();
  }

  let labPublishFrame = 0;
  let labPublishPending = false;

  function cancelLabPublish() {
    if (labPublishFrame) {
      cancelAnimationFrame(labPublishFrame);
      labPublishFrame = 0;
    }
    labPublishPending = false;
  }

  function flushLabPublish() {
    if (!labPublishPending) return;
    cancelLabPublish();
    syncPositionState();
    publish();
  }

  function scheduleLabPublish() {
    labPublishPending = true;
    if (typeof requestAnimationFrame !== "function") {
      flushLabPublish();
      return;
    }
    if (labPublishFrame) return;
    labPublishFrame = requestAnimationFrame(() => {
      labPublishFrame = 0;
      if (!labPublishPending) return;
      labPublishPending = false;
      syncPositionState();
      publish();
    });
  }

  function updateLabSettings(
    change: (settings: LabSettings) => LabSettings,
    { coalesce = false }: LabUpdateOptions = {}
  ) {
    const settings = change(lab.settings);
    lab = { ...lab, settings };
    engine.lab.set(effectiveSettings(), loudnessOf(Q.current(queue)));
    save.lab(settings);
    syncLab();
    if (coalesce) {
      scheduleLabPublish();
    } else {
      cancelLabPublish();
      syncPositionState();
      publish();
    }
  }

  const updateRack = <K extends keyof LabSettings["rack"]>(
    block: K,
    patch: Partial<LabSettings["rack"][K]>,
    options?: LabUpdateOptions
  ) =>
    updateLabSettings(
      (settings) => ({
        ...settings,
        rack: {
          ...settings.rack,
          [block]: { ...settings.rack[block], ...patch },
        },
      }),
      options
    );

  /** What the last track ending does, as the playback policy says. */
  const queueEnds: Record<QueueEnd, () => void> = {
    stop: () => engine.pause(),
    rewind() {
      engine.pause();
      queue = Q.rewind(queue);
      loadCurrent({ autoplay: false, position: 0 });
    },
    clear: unload,
  };

  /** Drops the whole queue and stops. */
  function unload() {
    metadata.cancel();
    queue = Q.empty;
    loadCurrent({ autoplay: false });
  }

  function advance({ auto }: { auto: boolean }) {
    if (auto && prefs.repeat === "one") return engine.restart();
    const advanced = Q.forward(queue, prefs.repeat);
    if (!advanced) {
      if (auto) queueEnds[policy.playback.queueEnd]();
      return;
    }
    queue = advanced;
    loadCurrent({ autoplay: true });
  }

  function settleQueue() {
    queueSettled = true;
    const cue = waitingCue;
    waitingCue = null;
    cue?.();
  }

  function addTracks(items: MusicPlayerTrack[], next: boolean) {
    if (items.length === 0) return;
    const wasEmpty = queue.pos < 0;
    queue = next ? Q.insertNext(queue, items) : Q.append(queue, items);
    byHand = true;
    // Behind a playing track there is nothing to load, and a comparison that
    // is running carries on.
    if (wasEmpty) loadCurrent({ autoplay: policy.playback.queueingStarts });
    else publish();
    prefetchMetadata();
    notify({
      kind: "queued",
      count: items.length,
      title: trackLabel(items[0]!),
      next,
    });
  }

  const actions: PlayerActions = Object.freeze({
    playNow(items, startIndex = 0, from = null) {
      const current = Q.current(queue);
      if (items.length === 1 && current && sameMusic(current, items[0]!)) {
        queue = Q.withCurrent(queue, items[0]!);
        loadCurrent({ autoplay: true });
        prefetchMetadata();
        return;
      }
      replacing(() => {
        metadata.cancel();
        queue = Q.replace(items, startIndex, prefs.shuffle);
        byHand = false;
        origin = from;
        loadCurrent({ autoplay: items.length > 0 });
        prefetchMetadata();
      });
    },
    playRest(items, from) {
      const current = Q.current(queue);
      if (!current) return;
      replacing(() => {
        metadata.cancel();
        const at = items.findIndex((item) => sameMusic(item, current));
        queue =
          at < 0
            ? Q.replace([current, ...items], 0, prefs.shuffle)
            : Q.withCurrent(Q.replace(items, at, prefs.shuffle), current);
        byHand = false;
        origin = from;
        publish();
        prefetchMetadata();
      });
    },
    playAt(item, position) {
      const current = Q.current(queue);
      // Side B plays on side A's timeline, ahead of it by the pair's offset.
      if (compare?.active === "b" && compare.b.asset.id === item.asset.id) {
        actions.seek(
          Math.max(0, position - compareOffsetSeconds(compare.diff))
        );
        engine.play();
        return;
      }
      if (current && sameMusic(current, item)) {
        if (current.asset.id !== item.asset.id) {
          queue = Q.withCurrent(queue, item);
        }
        loadCurrent({ autoplay: true, position });
        prefetchMetadata();
        return;
      }
      replacing(() => {
        metadata.cancel();
        queue = Q.replace([item], 0, prefs.shuffle);
        byHand = false;
        origin = null;
        loadCurrent({ autoplay: true, position });
        prefetchMetadata();
      });
    },
    cue(item, position) {
      if (!queueSettled) {
        waitingCue = () => actions.cue(item, position);
        return;
      }
      const current = Q.current(queue);
      const isCurrent = current?.asset.id === item.asset.id;
      if (!isCurrent) {
        if (isPlaying) return;
        const queued = queue.tracks.findIndex(
          (track) => track.asset.id === item.asset.id
        );
        if (queued >= 0) queue = Q.jumpTo(queue, queued);
        else if (current && sameMusic(current, item)) {
          queue = Q.withCurrent(queue, item);
        } else {
          queue = Q.insertNext(queue, [item]);
          if (current) queue = { ...queue, pos: queue.pos + 1 };
        }
      }
      loadCurrent({ autoplay: false, position });
      if (!isCurrent) prefetchMetadata();
    },
    enqueue: (items) => addTracks(items, false),
    playNext: (items) => addTracks(items, true),
    next: () => advance({ auto: false }),
    prev() {
      if (queue.pos < 0) return;
      if (engine.time > policy.playback.previousRestartsAfterSeconds) {
        return engine.restart();
      }
      queue = Q.backward(queue);
      loadCurrent({ autoplay: true });
    },
    seek(position) {
      engine.seek(position);
      emitProgress(position);
      keepPosition();
      syncPositionState();
      syncCrossfade();
    },
    jump(qIndex) {
      queue = Q.jumpTo(queue, qIndex);
      loadCurrent({ autoplay: true });
    },
    remove(qIndex) {
      queue = Q.removeAt(queue, qIndex);
      loadCurrent({ autoplay: isPlaying });
    },
    removeOwned(ownerType, ownerIds) {
      const kept = queue.tracks.map(
        (track) =>
          track.ownerType !== ownerType || !ownerIds.includes(track.ownerId)
      );
      if (kept.every(Boolean)) return;
      // From the end, so the indexes still to go stay true.
      for (let i = kept.length - 1; i >= 0; i -= 1) {
        if (!kept[i]) queue = Q.removeAt(queue, i);
      }
      loadCurrent({ autoplay: isPlaying });
    },
    move(fromQIndex, toQIndex) {
      const moved = Q.moveItem(queue, fromQIndex, toQIndex);
      if (moved === queue) return;
      queue = moved;
      byHand = true;
      publish();
    },
    clearUpcoming() {
      const cleared = Q.upcoming(queue).map((entry) => entry.track);
      if (cleared.length === 0) return;
      const before = { queue, byHand, origin };
      queue = Q.clearUpcoming(queue);
      const after = queue;
      byHand = false;
      publish();
      notify({
        kind: "cleared",
        count: cleared.length,
        undo() {
          // Anything done to the queue since stays: the cleared tracks go
          // back on the end of it.
          if (queue === after) ({ queue, byHand, origin } = before);
          else if (queue.pos < 0) {
            queue = Q.replace(cleared, 0, false);
            byHand = true;
            loadCurrent({ autoplay: false });
          } else {
            queue = Q.append(queue, cleared);
            byHand = true;
          }
          publish();
          prefetchMetadata();
        },
      });
    },
    close() {
      if (queue.pos < 0) return;
      const held = holdQueue();
      unload();
      notify({ kind: "closed", undo: () => putBack(held) });
    },
    play() {
      if (queue.pos < 0) return;
      if (loadError && loadError.assetId === Q.current(queue)?.asset.id) {
        actions.retry();
        return;
      }
      engine.play();
    },
    pause: () => engine.pause(),
    retry() {
      if (!loadError) return;
      // Dropping the loaded source is what gets `loadCurrent` past its
      // same-source short-circuit; the reload it starts clears `loadError`.
      // `pendingSeek` is where a load that never finished was to start.
      loadedSrc = null;
      const position = pendingSeek ?? progress;
      loadCurrent({ autoplay: true, position: position > 0 ? position : null });
    },
    retryLab() {
      if (lab.phase !== "unavailable" || !lab.retryable) return;
      if (compare?.phase === "unavailable" && compare.retryable) {
        actions.startCompare(compare.b);
        return;
      }
      engine.lab.retry();
    },
    retryCompare() {
      if (!compare || compare.phase !== "unavailable" || !compare.retryable) {
        return;
      }
      actions.startCompare(compare.b);
    },
    togglePlay() {
      if (queue.pos < 0) return;
      if (isPlaying) engine.pause();
      else actions.play();
    },
    toggleShuffle() {
      const shuffle = !prefs.shuffle;
      queue = Q.reshuffle(queue, shuffle);
      updatePrefs({ shuffle });
    },
    cycleRepeat: () => updatePrefs({ repeat: nextRepeat[prefs.repeat] }),
    setVolume: (volume) =>
      updatePrefs({ volume: clamp(volume, 0, 1), muted: false }),
    toggleMute: () => updatePrefs({ muted: !prefs.muted }),
    setLabMode: (mode) =>
      updateLabSettings((settings) => ({ ...settings, mode })),
    setSpeed: (speed, options) =>
      updateLabSettings(
        (settings) => ({
          ...settings,
          speed: clampToRange(speed, policy.lab.speedRange),
        }),
        options
      ),
    setPitch: (semitones, options) =>
      updateLabSettings(
        (settings) => ({
          ...settings,
          pitch: clampToRange(semitones, policy.lab.pitchRange),
        }),
        options
      ),
    setEqBand: (index, patch, options) =>
      updateLabSettings(
        (settings) => ({
          ...settings,
          rack: {
            ...settings.rack,
            eq: {
              ...settings.rack.eq,
              bands: settings.rack.eq.bands.map((band, i) =>
                i === index ? clampEqBandPatch(band, patch) : band
              ),
            },
          },
        }),
        options
      ),
    setEqCurve(gains) {
      eqCurve = gains;
      engine.lab.setEqCurve(effectiveCurve());
    },
    setEqOn: (on) => updateRack("eq", { on }),
    setComp: (patch, options) => updateRack("comp", patch, options),
    setReverb: (patch, options) => updateRack("reverb", patch, options),
    setAudition: (patch) =>
      updateLabSettings((settings) => ({
        ...settings,
        auditions: { ...settings.auditions, ...patch },
      })),
    flushLab: flushLabPublish,
    pinLab: (pinned) => updateLab({ pinned }),
    setLabBypass(bypass) {
      if (lab.bypass === bypass) return;
      lab = { ...lab, bypass };
      engine.lab.set(effectiveSettings(), loudnessOf(Q.current(queue)));
      engine.lab.setEqCurve(effectiveCurve());
      syncLab();
      syncPositionState();
      publish();
    },
    resetLab() {
      eqCurve = null;
      engine.lab.setEqCurve(null);
      lab = { ...lab, bypass: false };
      updateLabSettings(() => labSettingsFrom(policy.lab));
    },
    requestAnalysis: () =>
      engine.requestAnalysis(policy.playback.analysisOnTouch),
    startCompare(b) {
      const current = Q.current(queue);
      if (!current) return;
      if (compare) compareEngine(compare).end("a");
      const unmatched = isCoarsePointer();
      const started: CompareState = {
        b,
        active: "a",
        matched: !unmatched,
        unmatched,
        phase: "preparing",
        reason: null,
        retryable: false,
        diff: null,
      };
      compare = started;
      compareProgress = 0;
      const seq = ++compareSeq;
      const aId = current.trackAudio?.id;
      const bId = b.trackAudio?.id;
      // No structural alignment on a coarse pointer: there is no decode to
      // align against, so an unmatched comparison skips the diff fetch and
      // starts both sources from the same transport position.
      const aligns = !unmatched && aId != null && bId != null;
      // The Lab reports its own download progress through `compareState`; the
      // plain elements have nothing equivalent to wait on, so an unmatched
      // comparison is ready as soon as it is asked for.
      comparePending = { engine: !unmatched, diff: aligns };
      // `compare` is already `started`, so an unmatched comparison releases
      // the Lab here at once — a pinned Lab or a Lab-needing setting would
      // otherwise keep playing A out loud while B starts beside it on the
      // elements.
      syncLab();
      compareEngine(started).start({
        src: mediaProxyUrl(b.asset.assetPath),
        assetId: b.asset.id,
      });
      routeCompare();
      if (aligns) {
        // One read per comparison: B's offset and the change strip both come
        // from it. A failed read aligns nothing and draws no strip.
        void fetchDiff(aId, bId)
          .catch(() => null)
          .then((diff) => {
            if (seq !== compareSeq || compare?.phase !== "preparing") return;
            engine.lab.compare.align(compareOffsetSeconds(diff));
            compare = { ...compare, diff };
            comparePending = { ...comparePending, diff: false };
            publish();
            settleCompare();
          });
      }
      if (unmatched) settleCompare();
      publish();
    },
    swapCompare() {
      if (compare?.phase !== "ready") return;
      compare = { ...compare, active: compare.active === "a" ? "b" : "a" };
      routeCompare();
      publish();
    },
    setCompareMatched(on) {
      if (!compare) return;
      compare = { ...compare, matched: on };
      routeCompare();
      publish();
    },
    endCompare() {
      if (!compare) return;
      const { b, active, phase, unmatched } = compare;
      const keep = phase === "ready" ? active : "a";
      const endOn = unmatched ? engine.compare : engine.lab.compare;
      clearCompare();
      if (keep === "b") {
        queue = Q.withCurrent(queue, b);
        adoptTrack(b, mediaProxyUrl(b.asset.assetPath));
        setMediaMetadata();
      }
      endOn.end(keep);
      if (keep === "b") emitProgress(engine.time);
      syncLab();
      syncPositionState();
      publish();
    },
    bounce() {
      if (lab.bypass) return;
      const current = Q.current(queue);
      if (!current) return;
      bounceAbort?.abort();
      bounced = null;
      const controller = new AbortController();
      bounceAbort = controller;
      const uploadTarget =
        current.ownerType === "track" && current.projectId != null
          ? { projectId: current.projectId, trackId: current.ownerId }
          : null;
      const appliedSettings = effectiveSettings();
      const name = bounceName(
        trackLabel(current),
        current.trackAudio?.version,
        appliedSettings,
        { ...policy.lab, normaliseTargetLufs: loudnessOf(current).targetLufs }
      );
      updateBounce({ phase: "rendering", fraction: 0 });
      void (async () => {
        const mod =
          runBounce && bounceDeps ? null : await import("@/lib/dsp/bounce");
        const execBounce = runBounce ?? mod!.bounce;
        const deps = (bounceDeps ?? mod!.defaultBounceDeps)();
        return execBounce(
          {
            source: {
              src: mediaProxyUrl(current.asset.assetPath),
              assetId: current.asset.id,
            },
            settings: appliedSettings,
            loudness: loudnessOf(current),
            curve: lab.bypass ? null : (eqCurve ?? engine.lab.curve),
            name,
          },
          deps,
          (status) => {
            if (!controller.signal.aborted) updateBounce(status);
          },
          controller.signal
        );
      })().then(
        (file) => {
          if (controller.signal.aborted) return;
          bounced = uploadTarget ? { file, ...uploadTarget } : null;
          updateBounce({
            phase: "downloaded",
            name: file.name,
            canUpload: bounced !== null,
          });
        },
        (error: unknown) => {
          if (controller.signal.aborted) return;
          updateBounce({ phase: "failed", reason: bounceFailureReason(error) });
        }
      );
    },
    uploadBounce(as) {
      if (!bounced) return;
      if (
        bounce?.phase === "rendering" ||
        bounce?.phase === "encoding" ||
        bounce?.phase === "uploading"
      ) {
        return;
      }
      const target = { ...bounced, as };
      bounceAbort?.abort();
      const controller = new AbortController();
      bounceAbort = controller;
      updateBounce({ phase: "uploading", fraction: 0 });
      void (async () => {
        const mod =
          runUploadBounce && bounceDeps
            ? null
            : await import("@/lib/dsp/bounce");
        const execUpload = runUploadBounce ?? mod!.uploadBounce;
        const deps = (bounceDeps ?? mod!.defaultBounceDeps)();
        return execUpload(
          target,
          deps,
          (fraction) => {
            if (!controller.signal.aborted) {
              updateBounce({ phase: "uploading", fraction });
            }
          },
          controller.signal
        );
      })().then(
        (result) => {
          if (controller.signal.aborted) return;
          if (isActionError(result)) {
            updateBounce({
              phase: "failed",
              reason: result.error,
              canUpload: true,
            });
            return;
          }
          bounced = null;
          updateBounce({
            phase: "done",
            assetId: result.id,
            name: result.name,
            version: result.version,
          });
        },
        (error: unknown) => {
          if (controller.signal.aborted) return;
          updateBounce({
            phase: "failed",
            reason: bounceFailureReason(error),
            canUpload: true,
          });
        }
      );
    },
  });

  publish();

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: () => snapshot,
    getServerSnapshot: () => serverSnapshot,
    subscribeProgress(listener) {
      progressListeners.add(listener);
      return () => progressListeners.delete(listener);
    },
    getProgress: () => progress,
    subscribeLoudness(listener) {
      loudnessListeners.add(listener);
      return () => loudnessListeners.delete(listener);
    },
    subscribeSpectrum(listener) {
      spectrumListeners.add(listener);
      return () => spectrumListeners.delete(listener);
    },
    subscribeGr(listener) {
      grListeners.add(listener);
      return () => grListeners.delete(listener);
    },
    subscribeNotices(listener) {
      noticeListeners.add(listener);
      return () => noticeListeners.delete(listener);
    },
    actions,

    setPolicy(next) {
      const retarget =
        next.lab.normaliseTargetLufs !== policy.lab.normaliseTargetLufs;
      const keeping = next.playback.persistQueue;
      const keepingChanged = keeping !== policy.playback.persistQueue;
      policy = next;
      if (retarget) {
        engine.lab.set(effectiveSettings(), loudnessOf(Q.current(queue)));
      }
      // Turned on, the queue as it stands is kept at once; turned off, the
      // kept one is forgotten rather than waiting to come back later.
      if (keepingChanged && keptQueueRead) {
        if (keeping) keepQueue();
        else {
          save.queue(null);
          save.position(null);
        }
      }
      syncLab();
      syncCrossfade();
      if (retarget) publish();
    },

    restoreQueue() {
      if (keptQueueRead) return;
      keptQueueRead = true;
      if (!persist || !policy.playback.persistQueue) return settleQueue();
      const kept = readStoredQueue(persist);
      if (!kept) return settleQueue();
      const at = readStoredPosition(persist);
      void resolveQueue(kept.entries)
        .then(
          (resolved) => {
            if (destroyed) return;
            const tracks = resolved.filter((track) => track !== null);
            const restored = Q.replace(
              tracks,
              keptPosition(resolved, kept.pos),
              false
            );
            const position =
              at !== null && Q.current(restored)?.asset.id === at.assetId
                ? at.seconds
                : null;
            const held = {
              queue: restored,
              byHand: kept.byHand ?? false,
              origin: kept.origin ?? null,
            };
            if (queue.pos >= 0) {
              // The listener started something first. That stays, and a queue
              // they had built is offered back as any other replaced one is.
              const lost = held.byHand ? Q.upcoming(restored).length : 0;
              if (lost > 0) {
                notify({
                  kind: "replaced",
                  count: lost,
                  undo: () =>
                    putBack({
                      ...held,
                      position: position ?? 0,
                      playing: false,
                    }),
                });
              }
              return;
            }
            if (tracks.length === 0) {
              keepQueue();
              return;
            }
            ({ queue, byHand, origin } = held);
            loadCurrent({ autoplay: false, position });
            prefetchMetadata();
          },
          // Nothing was read, which says nothing about whether it is gone: what
          // is kept stays kept.
          () => {}
        )
        .then(() => {
          if (!destroyed) settleQueue();
        });
    },

    keepNow() {
      keepPosition();
      save.flush();
    },

    /**
     * Action handlers are document-global, so the last registration wins and
     * only a mounted store may hold them. Binding from an effect — rather than
     * at construction — keeps a store React discards from claiming the OS keys.
     */
    bindMediaSession() {
      const session = mediaSession();
      if (!session) return () => {};

      const seekBy = (
        direction: -1 | 1,
        details?: MediaSessionActionDetails
      ) => {
        if (queue.pos < 0) return;
        const step =
          details?.seekOffset && details.seekOffset > 0
            ? details.seekOffset
            : policy.playback.seekSmallSeconds > 0
              ? policy.playback.seekSmallSeconds
              : DEFAULT_SEEK_OFFSET_SECONDS;
        const max =
          duration > 0 && Number.isFinite(duration) ? duration : Infinity;
        const current = Number.isFinite(engine.time) ? engine.time : 0;
        actions.seek(clamp(current + direction * step, 0, max));
      };

      const handlers: [MediaSessionAction, MediaSessionActionHandler][] = [
        ["play", actions.play],
        ["pause", actions.pause],
        ["previoustrack", actions.prev],
        [
          "seekto",
          (details) => {
            if (details.seekTime != null) actions.seek(details.seekTime);
          },
        ],
        ["seekbackward", (details) => seekBy(-1, details)],
        ["seekforward", (details) => seekBy(1, details)],
      ];

      mediaSessionBound = true;
      nextTrackRegistered = null;
      handlers.forEach(([action, handler]) =>
        setMediaActionHandler(session, action, handler)
      );
      syncMediaSessionHandlers();
      setMediaMetadata();

      return () => {
        mediaSessionBound = false;
        nextTrackRegistered = null;
        handlers.forEach(([action]) =>
          setMediaActionHandler(session, action, null)
        );
        setMediaActionHandler(session, "nexttrack", null);
        session.metadata = null;
        session.playbackState = "none";
      };
    },

    destroy() {
      destroyed = true;
      clearTimeout(releaseTimer);
      clearTimeout(crossfadeTimer);
      releaseTimer = undefined;
      crossfadeTimer = undefined;
      save.cancel();
      cancelLabPublish();
      stopProgressLoop();
      metadata.cancel();
      bounceAbort?.abort();
      bounced = null;
      engine.destroy();
      listeners.clear();
      progressListeners.clear();
      loudnessListeners.clear();
      spectrumListeners.clear();
      grListeners.clear();
      noticeListeners.clear();
    },
  };
}
