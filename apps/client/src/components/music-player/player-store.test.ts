import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
  mock,
} from "bun:test";
import { stubGlobal, unstubAllGlobals } from "@workspace/test/globals";
import { waitFor } from "@workspace/test/wait-for";
import { DEFAULT_LAB } from "@/lib/dsp/lab-settings";
import { DEFAULT_LAB_POLICY } from "@/lib/policies/lab";
import { DEFAULT_PLAYBACK } from "@/lib/policies/playback";
import { mediaProxyUrl } from "@/lib/utils";
import { DEFAULT_PLAYER_INITIAL, playerInitial } from "./player-initial";
import type { StoredQueueEntry } from "./player-storage";
import type { PlayerNotice, PlayerStoreOptions } from "./player-store";
import type { PlaybackPolicy } from "@/lib/policies/playback";
import type { AudioEngine, AudioEngineEvents } from "./player-engine";
import type { AddedBounce, BounceDeps } from "@/lib/dsp/bounce";
import type { MusicPlayerTrack } from "./types";
import type { TrackAudioDiff } from "@workspace/api/api";

// A complete stand-in, not just `getMusicPlayerMetadata`: `bun test --parallel`
// shares one module registry across files, and `action-context.test.ts` mocks
// this same module with its own shape. Whichever mock wins the race, every
// export the real module has needs to exist here too, or the loser's import
// of a name this file left out throws.
mock.module("@/actions/tracks", () => ({
  getTracksForCollection: mock(),
  getTracksPageForProject: mock(),
  getTrack: mock(),
  createTrack: mock(),
  updateTrackNumber: mock(),
  getTrackSummaries: mock(),
  getTrackLabels: mock(),
}));

mock.module("@/actions/player-metadata", () => ({
  getMusicPlayerMetadata: mock(),
}));

const { createPlayerStore, matchGains } = await import("./player-store");

const RELEASE_DELAY_MS = DEFAULT_LAB_POLICY.releaseDelayMs;

/** What `normalise` reads for a version of `lufs`, at the default target. */
const loudness = (lufs: number | null) => ({
  lufs,
  targetLufs: DEFAULT_LAB_POLICY.normaliseTargetLufs,
});
const { silentEngine } = await import("./player-engine");

type Handler = () => void;

/** The parts of `HTMLAudioElement` the engine drives, with its events exposed. */
class FakeAudio {
  private handlers = new Map<string, Set<Handler>>();
  bound = false;
  volume = 1;
  muted = false;
  playbackRate = 1;
  preservesPitch = false;
  currentTime = 0;
  duration = 0;
  paused = true;
  src = "";

  addEventListener(type: string, handler: Handler) {
    this.bound = true;
    const forType = this.handlers.get(type) ?? new Set<Handler>();
    forType.add(handler);
    this.handlers.set(type, forType);
  }
  removeEventListener(type: string, handler: Handler) {
    this.handlers.get(type)?.delete(handler);
  }
  removeAttribute() {
    this.src = "";
  }
  load() {}
  pause() {}
  play() {
    return Promise.resolve();
  }

  emit(type: string) {
    this.handlers.get(type)?.forEach((handler) => handler());
  }
}

const created: FakeAudio[] = [];

class AudioStub extends FakeAudio {
  constructor() {
    super();
    created.push(this);
  }
}

/**
 * The engine's playback element. It is the only one the engine listens to —
 * it also builds a throwaway element to probe whether volume is controllable.
 */
const audio = () => created.find((element) => element.bound)!;

const setPositionState = mock();

/** A match-EQ reference to a version of `track`, as the Lab stores one. */
const reference = (audioId: number) => ({
  audioId,
  ownerType: "track" as const,
  ownerId: 1,
});

const track: MusicPlayerTrack = {
  ownerType: "track",
  ownerId: 1,
  metadataResolved: true,
  asset: {
    id: 7,
    name: "take.wav",
    assetPath: "./static/assets/take.wav",
  },
};

const trackB: MusicPlayerTrack = {
  ...track,
  asset: { ...track.asset, id: 8, name: "take-b.wav" },
};

const trackNext: MusicPlayerTrack = {
  ...track,
  asset: { ...track.asset, id: 9, name: "next.wav" },
};

/** Loads the track and reports its duration, as an element would. */
function playing(duration: number) {
  const store = createPlayerStore();
  store.actions.playNow([track]);
  audio().duration = duration;
  audio().emit("durationchange");
  setPositionState.mockClear();
  return store;
}

beforeEach(() => {
  created.length = 0;
  stubGlobal("window", globalThis);
  stubGlobal("Audio", AudioStub);
  stubGlobal("localStorage", {
    getItem: () => null,
    setItem: () => {},
  });
  stubGlobal(
    "MediaMetadata",
    class {
      constructor(init: MediaMetadataInit) {
        Object.assign(this, init);
      }
    }
  );
  stubGlobal("navigator", {
    mediaSession: {
      setPositionState,
      setActionHandler: mock(),
      metadata: null,
      playbackState: "none",
    },
  });
});

afterEach(() => {
  unstubAllGlobals();
  setPositionState.mockClear();
});

describe("media session position state", () => {
  it("reports seek position and playback speed, clamps position to [0, duration], and clears on queue clear", () => {
    const store = playing(180);

    store.actions.seek(30);
    expect(setPositionState).toHaveBeenCalledWith({
      duration: 180,
      playbackRate: 1,
      position: 30,
    });

    // Negative currentTime is clamped to 0 instead of throwing in setPositionState.
    audio().currentTime = -5;
    store.actions.setSpeed(1.5);
    expect(setPositionState).toHaveBeenLastCalledWith({
      duration: 180,
      playbackRate: 1.5,
      position: 0,
    });

    store.actions.seek(30);
    store.actions.close();
    expect(setPositionState).toHaveBeenLastCalledWith();
  });

  it("publishes 256/1024 webp artwork with version suffix, falling back to /icon/default png without cover", () => {
    const store = createPlayerStore();
    store.actions.playNow([
      {
        ...track,
        title: "Nightfall",
        artists: ["Alex"],
        album: "EP",
        cover: "images/cover.png",
        trackAudio: { id: 9, version: 3, isPrimary: true },
      },
    ]);

    const meta = navigator.mediaSession
      .metadata as unknown as MediaMetadataInit;
    expect(meta.title).toBe("Nightfall · v3");
    expect(meta.artist).toBe("Alex");
    expect(meta.album).toBe("EP");
    expect(meta.artwork).toEqual([
      {
        src: "/media/images/cover.png?w=256",
        sizes: "256x256",
        type: "image/webp",
      },
      {
        src: "/media/images/cover.png?w=1024",
        sizes: "1024x1024",
        type: "image/webp",
      },
    ]);

    // Without cover or trackAudio, uses the PNG fallback icon and bare title.
    store.actions.playNow([
      {
        ...track,
        title: "Sketch",
        cover: undefined,
        trackAudio: undefined,
        asset: {
          id: 99,
          name: "sketch.wav",
          assetPath: "./static/assets/s.wav",
        },
      },
    ]);
    const fallback = navigator.mediaSession
      .metadata as unknown as MediaMetadataInit;
    expect(fallback.title).toBe("Sketch");
    expect(fallback.artwork).toEqual([
      { src: "/icon/default", sizes: "512x512", type: "image/png" },
    ]);
  });

  it("registers seekbackward/seekforward handlers and toggles nexttrack based on queue state", () => {
    const registered = new Map<
      MediaSessionAction,
      MediaSessionActionHandler | null
    >();
    (
      navigator.mediaSession.setActionHandler as ReturnType<typeof mock>
    ).mockImplementation(
      (
        action: MediaSessionAction,
        handler: MediaSessionActionHandler | null
      ) => {
        registered.set(action, handler);
      }
    );

    const store = playing(180);
    const unbind = store.bindMediaSession();

    // Single track with repeat off: no nexttrack handler registered.
    expect(registered.get("nexttrack")).toBeNull();
    expect(typeof registered.get("seekbackward")).toBe("function");
    expect(typeof registered.get("seekforward")).toBe("function");

    // seekforward respects policy seekSmallSeconds (default 5s) and explicit seekOffset.
    store.actions.seek(20);
    registered.get("seekforward")?.({ action: "seekforward" });
    expect(audio().currentTime).toBe(25);

    registered.get("seekforward")?.({ action: "seekforward", seekOffset: 15 });
    expect(audio().currentTime).toBe(40);

    // seekbackward clamps to 0.
    registered.get("seekbackward")?.({
      action: "seekbackward",
      seekOffset: 100,
    });
    expect(audio().currentTime).toBe(0);

    // Enqueuing a second track dynamically registers nexttrack.
    store.actions.enqueue([
      {
        ...track,
        asset: {
          id: 42,
          name: "two.wav",
          assetPath: "./static/assets/two.wav",
        },
      },
    ]);
    expect(typeof registered.get("nexttrack")).toBe("function");

    // Advancing to the last track clears nexttrack again.
    store.actions.next();
    expect(registered.get("nexttrack")).toBeNull();

    unbind();
    expect(registered.get("seekbackward")).toBeNull();
    expect(registered.get("seekforward")).toBeNull();
    expect(registered.get("nexttrack")).toBeNull();
  });
});

describe("playAt", () => {
  const other: MusicPlayerTrack = {
    ...track,
    asset: { ...track.asset, id: 21, assetPath: "./static/assets/other.wav" },
  };

  const numbered = (id: number): MusicPlayerTrack => ({
    ...track,
    asset: { ...track.asset, id, assetPath: `./static/assets/take-${id}.wav` },
  });

  it("seeks and plays in place without reloading or dropping the queue, clamping past-end to 0", () => {
    const items = [1, 2, 3, 4, 5].map(numbered);
    const store = createPlayerStore();
    store.actions.playNow(items);
    audio().duration = 120;
    audio().emit("durationchange");
    const elements = created.length;
    const play = mock(() => Promise.resolve());
    audio().play = play;

    store.actions.playAt(items[0]!, 30);
    expect(audio().currentTime).toBe(30);
    expect(play).toHaveBeenCalled();
    expect(created.length).toBe(elements);
    expect(store.getSnapshot().duration).toBe(120);
    expect(store.getSnapshot().upcoming).toHaveLength(4);

    store.actions.playAt(items[0]!, 300);
    expect(audio().currentTime).toBe(0);
  });

  it("carries a pending seek through an in-flight load even when upcoming tracks are enqueued", () => {
    const store = createPlayerStore();
    store.actions.playNow([track]);
    store.actions.playAt(track, 30);
    store.actions.enqueue([other]);

    audio().duration = 120;
    audio().emit("durationchange");
    expect(audio().currentTime).toBe(30);
  });

  it("replaces the queue for another item and seeks once its duration arrives", () => {
    const store = playing(120);
    store.actions.enqueue([numbered(31)]);

    store.actions.playAt(other, 45);
    expect(store.getSnapshot().current?.asset.id).toBe(other.asset.id);
    expect(store.getSnapshot().upcoming).toHaveLength(0);
    expect(audio().currentTime).toBe(0);

    audio().duration = 200;
    audio().emit("durationchange");
    expect(audio().currentTime).toBe(45);
  });

  it("drops deleted rows' audio from the queue and plays on from the next one left", () => {
    const owned = (id: number, ownerId: number): MusicPlayerTrack => ({
      ...numbered(id),
      ownerId,
    });
    const store = createPlayerStore();
    store.actions.playNow([owned(1, 50), owned(2, 51), owned(3, 50)]);

    store.actions.removeOwned("collection", [50]);
    expect(store.getSnapshot().upcoming).toHaveLength(2);

    store.actions.removeOwned("track", [50]);
    expect(store.getSnapshot().current?.asset.id).toBe(2);
    expect(store.getSnapshot().upcoming).toHaveLength(0);

    store.actions.removeOwned("track", [51]);
    expect(store.getSnapshot().current).toBeNull();
  });

  it("does not seek the next track with a position left by a load that never finished", () => {
    const store = createPlayerStore();
    store.actions.playAt(track, 30);

    store.actions.playNow([other]);
    audio().duration = 200;
    audio().emit("durationchange");

    expect(audio().currentTime).toBe(0);
    expect(store.getSnapshot().current?.asset.id).toBe(other.asset.id);
  });
});

/** A stand-in engine whose Lab controls record what the store asks of them. */
function fakeEngine({
  fetchDiff = async () => null,
  ...options
}: {
  fetchDiff?: (id: number, otherId: number) => Promise<TrackAudioDiff | null>;
} & Pick<
  PlayerStoreOptions,
  "initial" | "persist" | "resolveQueue" | "resolveProjectTarget"
> = {}) {
  let events!: AudioEngineEvents;
  const lab = {
    engage: mock(),
    retry: mock(),
    release: mock(),
    set: mock(),
    setEqCurve: mock(),
    curve: null,
    compare: { start: mock(), align: mock(), route: mock(), end: mock() },
  };
  /** The elements' own comparison, no Web Audio: a coarse pointer's path. */
  const compare = { start: mock(), align: mock(), route: mock(), end: mock() };
  const engine = {
    ...silentEngine,
    lab,
    compare,
    load: mock<AudioEngine["load"]>(() => {}),
    play: mock(() => {}),
    pause: mock(() => {}),
    restart: mock(() => {}),
    seek: mock<(seconds: number) => void>(() => {}),
    requestAnalysis: mock<AudioEngine["requestAnalysis"]>(() => {}),
    crossfade: mock<AudioEngine["crossfade"]>(() => true),
    prepareNext: mock<AudioEngine["prepareNext"]>(() => {}),
    time: 0,
  } satisfies AudioEngine;
  const store = createPlayerStore({
    createEngine: (bound) => {
      events = bound;
      return engine;
    },
    fetchDiff,
    ...options,
  });
  return { store, lab, compare, engine, events: () => events };
}

/** Stored blobs, as `localStorage` would hand them back. */
function storedSettings(entries: Record<string, unknown>) {
  stubGlobal("localStorage", {
    getItem: (key: string) =>
      key in entries ? JSON.stringify(entries[key]) : null,
    setItem: () => {},
  });
}

describe("Lab engagement", () => {
  afterEach(() => jest.useRealTimers());

  it("engages for an audition, cancels release if re-enabled within delay, and releases once delay expires", () => {
    jest.useFakeTimers();
    const { store, lab } = fakeEngine();

    store.actions.setAudition({ stereo: "mono" });
    expect(lab.engage).toHaveBeenCalledTimes(1);

    store.actions.setAudition({ stereo: "stereo" });
    jest.advanceTimersByTime(RELEASE_DELAY_MS / 2);
    store.actions.setAudition({ dim: true });
    jest.advanceTimersByTime(RELEASE_DELAY_MS * 2);
    expect(lab.release).not.toHaveBeenCalled();

    store.actions.setAudition({ dim: false });
    jest.advanceTimersByTime(RELEASE_DELAY_MS - 1);
    expect(lab.release).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    expect(lab.release).toHaveBeenCalledTimes(1);
  });

  it("engages for pinned Lab, held-pitch speed, and pitch shift, while keeping linked speed on the element", () => {
    const linked = fakeEngine();
    linked.store.actions.setLabMode("linked");
    linked.store.actions.setSpeed(1.4);
    expect(linked.lab.engage).not.toHaveBeenCalled();
    expect(linked.lab.set).toHaveBeenLastCalledWith(
      { ...DEFAULT_LAB, mode: "linked", speed: 1.4 },
      loudness(null)
    );

    const { store, lab } = fakeEngine();
    store.actions.pinLab(true);
    expect(lab.engage).toHaveBeenCalledTimes(1);
    expect(store.getSnapshot().lab.pinned).toBe(true);
    store.actions.pinLab(false);

    lab.engage.mockClear();
    store.actions.setSpeed(0.8);
    expect(lab.engage).toHaveBeenCalledTimes(1);

    store.actions.setSpeed(1);
    store.actions.setLabMode("pitch");
    lab.engage.mockClear();
    store.actions.setPitch(2);
    expect(lab.engage).toHaveBeenCalledTimes(1);
  });

  it("engages for a comparison and releases after the delay when it ends", () => {
    jest.useFakeTimers();
    const { store, lab } = fakeEngine();
    store.actions.playNow([track]);

    store.actions.startCompare(trackB);
    expect(lab.engage).toHaveBeenCalledTimes(1);

    store.actions.endCompare();
    jest.advanceTimersByTime(RELEASE_DELAY_MS - 1);
    expect(lab.release).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    expect(lab.release).toHaveBeenCalledTimes(1);
  });

  it("carries engine lab status and stored loudness into the Lab snapshot", () => {
    const { store, lab, events } = fakeEngine();

    events().labState?.({
      phase: "preparing",
      fraction: 0.421,
      source: "copy",
    });
    expect(store.getSnapshot().lab).toMatchObject({
      phase: "preparing",
      fraction: 0.42,
      source: "copy",
    });

    events().labState?.({
      phase: "unavailable",
      reason: "Too large",
      retryable: false,
    });
    expect(store.getSnapshot().lab).toMatchObject({
      phase: "unavailable",
      reason: "Too large",
      retryable: false,
    });

    store.actions.playNow([
      {
        ...track,
        trackAudio: { id: 1, version: 1, isPrimary: true, lufs: -9 },
      },
    ]);
    expect(lab.set).toHaveBeenLastCalledWith(DEFAULT_LAB, loudness(-9));
  });

  it("retries retryable Lab errors without resetting DSP settings and ignores non-retryable ones", () => {
    const { store, lab, events } = fakeEngine();
    store.actions.playNow([track]);
    store.actions.setSpeed(1.25);
    store.actions.setEqOn(true);

    events().labState?.({
      phase: "unavailable",
      reason: "This format cannot be decoded here",
      retryable: false,
    });
    store.actions.retryLab();
    expect(lab.retry).not.toHaveBeenCalled();

    events().labState?.({
      phase: "unavailable",
      reason: "The file could not be downloaded",
      retryable: true,
    });
    expect(store.getSnapshot().lab.retryable).toBe(true);

    store.actions.retryLab();
    expect(lab.retry).toHaveBeenCalledTimes(1);
    expect(store.getSnapshot().lab.settings.speed).toBe(1.25);
    expect(store.getSnapshot().lab.settings.rack.eq.on).toBe(true);

    events().labState?.({
      phase: "preparing",
      fraction: 0.2,
      source: "original",
    });
    store.actions.retryLab();
    expect(lab.retry).toHaveBeenCalledTimes(1);
  });
});

describe("match-EQ staleness", () => {
  const v1: MusicPlayerTrack = {
    ...track,
    trackAudio: { id: 10, version: 1, isPrimary: true },
  };
  const v2: MusicPlayerTrack = {
    ...track,
    asset: { ...track.asset, id: 30, assetPath: "./static/assets/v2.wav" },
    trackAudio: { id: 11, version: 2, isPrimary: false },
  };
  const otherTrack: MusicPlayerTrack = {
    ...track,
    ownerId: 2,
    asset: { ...track.asset, id: 20, assetPath: "./static/assets/other.wav" },
  };

  it("clears a reference on track change, own-version play, post-clear change, or reload onto another track", () => {
    const a = fakeEngine();
    a.store.actions.playNow([v1]);
    a.store.actions.setAudition({ matchEq: reference(42) });
    a.lab.setEqCurve.mockClear();
    a.store.actions.playNow([otherTrack]);
    expect(a.store.getSnapshot().lab.settings.auditions.matchEq).toBeNull();
    expect(a.lab.setEqCurve).toHaveBeenCalledWith(null);

    const b = fakeEngine();
    b.store.actions.playNow([v1]);
    b.store.actions.setAudition({ matchEq: reference(11) });
    b.lab.setEqCurve.mockClear();
    b.store.actions.playNow([v2]);
    expect(b.store.getSnapshot().lab.settings.auditions.matchEq).toBeNull();
    expect(b.lab.setEqCurve).toHaveBeenCalledWith(null);

    const c = fakeEngine();
    c.store.actions.playNow([v1]);
    c.store.actions.setAudition({ matchEq: reference(42) });
    c.store.actions.close();
    c.lab.setEqCurve.mockClear();
    c.store.actions.playNow([otherTrack]);
    expect(c.store.getSnapshot().lab.settings.auditions.matchEq).toBeNull();
    expect(c.lab.setEqCurve).toHaveBeenCalledWith(null);

    storedSettings({
      music_player_lab: {
        auditions: { matchEq: { audioId: 42, ownerType: "track", ownerId: 1 } },
      },
    });
    const d = fakeEngine();
    d.store.actions.playNow([otherTrack]);
    expect(d.store.getSnapshot().lab.settings.auditions.matchEq).toBeNull();
  });

  it("survives a version switch on the same track that does not touch the reference", () => {
    const { store, lab } = fakeEngine();
    store.actions.playNow([v1]);
    store.actions.setAudition({ matchEq: reference(99) });
    lab.setEqCurve.mockClear();

    store.actions.playNow([v2]);

    expect(store.getSnapshot().lab.settings.auditions.matchEq).toEqual(
      reference(99)
    );
    expect(lab.setEqCurve).not.toHaveBeenCalled();
  });
});

describe("stored Lab settings", () => {
  it("wait to be asked for after a reload, unless they are the defaults the listener set", () => {
    storedSettings({
      music_player_lab: {
        mode: "linked",
        speed: 1.15,
        rack: { eq: { on: true } },
      },
    });
    const { store, lab } = fakeEngine();
    store.actions.playNow([track]);
    expect(store.getSnapshot().lab.bypass).toBe(true);
    expect(store.getSnapshot().lab.settings.speed).toBe(1.15);
    expect(lab.engage).not.toHaveBeenCalled();
    for (const [settings] of lab.set.mock.calls) {
      expect(settings).toEqual(DEFAULT_LAB);
    }

    store.actions.setLabBypass(false);
    expect(lab.engage).toHaveBeenCalled();
    expect(lab.set.mock.calls.at(-1)?.[0].speed).toBe(1.15);

    const standing = playerInitial({
      playback: DEFAULT_PLAYBACK,
      lab: {
        ...DEFAULT_LAB_POLICY,
        compressor: { ...DEFAULT_LAB.rack.comp, on: true },
      },
    });
    storedSettings({});
    expect(
      createPlayerStore({ initial: standing }).getSnapshot().lab.bypass
    ).toBe(false);
  });

  it("drops malformed match-EQ references", () => {
    storedSettings({ music_player_lab: { auditions: { matchEq: 42 } } });
    expect(
      createPlayerStore().getSnapshot().lab.settings.auditions.matchEq
    ).toBeNull();
  });
});

describe("initial", () => {
  const seeded = playerInitial({
    playback: {
      ...DEFAULT_PLAYBACK,
      defaultVolume: 0.5,
      startMuted: true,
      repeat: "all",
    },
    lab: {
      ...DEFAULT_LAB_POLICY,
      timePitchMode: "linked",
      compressor: { ...DEFAULT_LAB.rack.comp, ratio: 8 },
    },
  });

  it("hydrates server and client snapshots identically from initial and applies initial prefs to audio", () => {
    for (const initial of [DEFAULT_PLAYER_INITIAL, seeded]) {
      const store = createPlayerStore({ initial });
      expect(store.getServerSnapshot()).toEqual(store.getSnapshot());
    }

    created.length = 0;
    const store = createPlayerStore({ initial: seeded });
    expect(store.getServerSnapshot().prefs).toEqual(seeded.prefs);
    expect(store.getServerSnapshot().lab.settings).toEqual(seeded.lab);
    expect(audio().volume).toBe(0.5);
    expect(audio().muted).toBe(true);
  });

  it("merges stored overrides over initial, persists to custom storage, and skips storage when persist is null", () => {
    jest.useFakeTimers();
    try {
      storedSettings({
        music_player_prefs: { volume: 0.3, muted: false },
        music_player_lab: { mode: "speed", speed: 1.2 },
      });
      const merged = createPlayerStore({ initial: seeded });
      expect(merged.getSnapshot().prefs).toEqual({
        volume: 0.3,
        muted: false,
        repeat: "all",
        shuffle: false,
      });
      expect(merged.getSnapshot().lab.settings).toMatchObject({
        mode: "speed",
        speed: 1.2,
      });
      expect(merged.getSnapshot().lab.settings.rack.comp.ratio).toBe(8);

      const data = new Map<string, string>([
        ["music_player_prefs", JSON.stringify({ volume: 0.25 })],
      ]);
      const persist = {
        getItem: (key: string) => data.get(key) ?? null,
        setItem: (key: string, value: string) => void data.set(key, value),
        removeItem: (key: string) => void data.delete(key),
      };
      const store = createPlayerStore({ persist });
      expect(store.getSnapshot().prefs.volume).toBe(0.25);
      store.actions.setVolume(0.75);
      jest.advanceTimersByTime(1000);
      expect(JSON.parse(data.get("music_player_prefs")!)).toMatchObject({
        volume: 0.75,
      });

      const unkept = createPlayerStore({ initial: seeded, persist: null });
      expect(unkept.getSnapshot().prefs).toEqual(seeded.prefs);
    } finally {
      jest.useRealTimers();
    }
  });

  it("resets the Lab to the policy's starting settings", () => {
    const store = createPlayerStore({ initial: seeded });
    store.actions.setSpeed(1.3);

    store.actions.resetLab();

    expect(store.getSnapshot().lab.settings).toEqual(seeded.lab);
  });
});

/** The default initial with `patch` over the playback policy. */
const withPlayback = (patch: Partial<PlaybackPolicy>) =>
  playerInitial({
    playback: { ...DEFAULT_PLAYBACK, ...patch },
    lab: DEFAULT_LAB_POLICY,
  });

/** One of a queue of distinct tracks, each with a source of its own. */
const numbered = (id: number): MusicPlayerTrack => ({
  ...track,
  asset: { ...track.asset, id, assetPath: `./static/assets/take-${id}.wav` },
});

describe("playback policy", () => {
  const [first, second] = [numbered(1), numbered(2)];
  const srcOf = (item: MusicPlayerTrack) => mediaProxyUrl(item.asset.assetPath);

  it("restarts past the previous-restart window, goes back inside it, and honors live policy updates", () => {
    const { store, engine } = fakeEngine();
    store.actions.playNow([first, second], 1);

    engine.time = 3.5;
    store.actions.prev();
    expect(engine.restart).toHaveBeenCalledTimes(1);

    engine.time = 2;
    store.actions.prev();
    expect(store.getSnapshot().current).toBe(first);

    store.actions.playNow([first, second], 1);
    engine.restart.mockClear();
    store.setPolicy({
      playback: { ...DEFAULT_PLAYBACK, previousRestartsAfterSeconds: 10 },
      lab: DEFAULT_LAB_POLICY,
    });
    engine.time = 6;
    store.actions.prev();
    expect(engine.restart).not.toHaveBeenCalled();
    expect(store.getSnapshot().current).toBe(first);
  });

  it("honors queueEnd policies: stop (default), rewind (stopped), and clear", () => {
    const stop = fakeEngine();
    stop.store.actions.playNow([first, second], 1);
    stop.events().ended();
    expect(stop.engine.pause).toHaveBeenCalled();
    expect(stop.store.getSnapshot().current).toBe(second);

    const rewind = fakeEngine({
      initial: withPlayback({ queueEnd: "rewind" }),
    });
    rewind.store.actions.playNow([first, second], 1);
    rewind.engine.play.mockClear();
    rewind.events().ended();
    expect(rewind.store.getSnapshot().current).toBe(first);
    expect(rewind.engine.load).toHaveBeenLastCalledWith({
      src: srcOf(first),
      assetId: first.asset.id,
    });
    expect(rewind.engine.play).not.toHaveBeenCalled();

    const clear = fakeEngine({ initial: withPlayback({ queueEnd: "clear" }) });
    clear.store.actions.playNow([first, second], 1);
    clear.events().ended();
    expect(clear.store.getSnapshot().current).toBeNull();
    expect(clear.store.getSnapshot().upcoming).toEqual([]);
  });

  it("respects queueingStarts and forwards analysisOnTouch to the engine", () => {
    const starts = fakeEngine();
    starts.store.actions.enqueue([first]);
    expect(starts.engine.play).toHaveBeenCalled();
    starts.store.actions.requestAnalysis();
    expect(starts.engine.requestAnalysis).toHaveBeenCalledWith(false);

    const waits = fakeEngine({
      initial: withPlayback({ queueingStarts: false, analysisOnTouch: true }),
    });
    waits.store.actions.playNext([first]);
    expect(waits.store.getSnapshot().current).toBe(first);
    expect(waits.engine.load).toHaveBeenCalled();
    expect(waits.engine.play).not.toHaveBeenCalled();
    waits.store.actions.requestAnalysis();
    expect(waits.engine.requestAnalysis).toHaveBeenCalledWith(true);
  });
});

describe("the queue a listener built", () => {
  const version = (id: number, trackId = id): MusicPlayerTrack => ({
    ...numbered(id),
    ownerId: trackId,
    trackAudio: { id: 200 + id, version: id, isPrimary: false },
  });
  const [a, b, c, d] = [version(1), version(2), version(3), version(4)];

  /** A store, the notices it gave, and what it holds by asset id. */
  function listening(options: Parameters<typeof fakeEngine>[0] = {}) {
    const fake = fakeEngine(options);
    const notices: PlayerNotice[] = [];
    fake.store.subscribeNotices((notice) => notices.push(notice));
    fake.engine.play.mockImplementation(() => fake.events().play());
    fake.engine.pause.mockImplementation(() => fake.events().pause());
    const held = () => {
      const { current, upcoming } = fake.store.getSnapshot();
      return [current, ...upcoming.map((entry) => entry.track)].map(
        (track) => track?.asset.id
      );
    };
    const undo = () => {
      const last = notices.at(-1);
      if (!last || !("undo" in last)) throw new Error("nothing to undo");
      last.undo();
    };
    return { ...fake, notices, held, undo };
  }

  it("clears only what is still to come, keeps the music going, and gives it back", () => {
    const { store, engine, notices, held, undo } = listening();
    store.actions.playNow([a, b, c]);
    engine.load.mockClear();

    store.actions.clearUpcoming();
    expect(held()).toEqual([1]);
    expect(store.getSnapshot().isPlaying).toBe(true);
    expect(engine.load).not.toHaveBeenCalled();

    undo();
    expect(held()).toEqual([1, 2, 3]);

    // Queued since: what was cleared goes back after it.
    store.actions.clearUpcoming();
    const cleared = notices.at(-1);
    store.actions.enqueue([d]);
    if (cleared?.kind !== "cleared") throw new Error("not cleared");
    cleared.undo();
    expect(held()).toEqual([1, 4, 2, 3]);
  });

  it("says nothing and changes nothing when there is nothing to clear", () => {
    const { store, notices, held } = listening();
    store.actions.playNow([a]);
    store.actions.clearUpcoming();
    expect(notices).toEqual([]);
    expect(held()).toEqual([1]);
  });

  it("closes the player whole, and undo brings it back where it was", () => {
    const { store, engine, events, held, undo } = listening();
    store.actions.playNow([a, b]);
    events().duration(200);
    engine.time = 42;

    store.actions.close();
    expect(store.getSnapshot().current).toBeNull();

    undo();
    expect(held()).toEqual([1, 2]);
    events().duration(200);
    expect(engine.seek).toHaveBeenLastCalledWith(42);
  });

  it("offers back a hand-built queue that Play replaced, and only one with tracks still to come", () => {
    const { store, engine, events, notices, held, undo } = listening();
    store.actions.playNow([a]);
    store.actions.enqueue([b, c]);
    store.actions.pause();
    engine.time = 12;

    store.actions.playNow([d]);
    expect(held()).toEqual([4]);
    expect(notices.at(-1)).toMatchObject({ kind: "replaced", count: 2 });

    engine.play.mockClear();
    undo();
    expect(held()).toEqual([1, 2, 3]);
    expect(engine.play).not.toHaveBeenCalled();
    expect(store.getSnapshot().isPlaying).toBe(false);
    events().duration(100);
    expect(engine.seek).toHaveBeenLastCalledWith(12);

    // A queue a list play made is not the listener's work.
    notices.length = 0;
    store.actions.close();
    notices.length = 0;
    store.actions.playNow([a, b]);
    store.actions.playNow([c]);
    expect(notices).toEqual([]);

    // One already played through has nothing left to lose.
    store.actions.enqueue([d]);
    store.actions.next();
    notices.length = 0;
    store.actions.playNow([a]);
    expect(notices).toEqual([]);
  });

  it("keeps the queue when another version of the playing track is played", () => {
    const { store, notices, held } = listening();
    const other = version(9, 1);
    store.actions.playNow([a, b]);
    store.actions.enqueue([c]);
    notices.length = 0;

    store.actions.playAt(other, 30);
    expect(held()).toEqual([9, 2, 3]);
    store.actions.playNow([a]);
    expect(held()).toEqual([1, 2, 3]);
    expect(notices).toEqual([]);
  });

  it("says what was queued, and where", () => {
    const { store, notices } = listening();
    store.actions.enqueue([{ ...a, title: "Nightfall" }]);
    store.actions.playNext([b, c]);
    expect(notices).toEqual([
      { kind: "queued", count: 1, title: "Nightfall", next: false },
      { kind: "queued", count: 2, title: "take.wav", next: true },
    ]);
  });

  it("knows the collection it came from, and queues the rest of one without interrupting the track", () => {
    const { store, engine, held } = listening();
    const origin = { collectionId: 5, name: "Longshore" };
    store.actions.playNow([a, b, c], 1, origin);
    expect(store.getSnapshot().origin).toEqual(origin);

    store.actions.playNow([b]);
    expect(store.getSnapshot().origin).toEqual(origin);

    store.actions.playNow([d]);
    expect(store.getSnapshot().origin).toBeNull();

    store.actions.playNow([version(9, 2)]);
    engine.load.mockClear();
    store.actions.playRest([a, b, c], origin);
    expect(held()).toEqual([9, 3]);
    expect(store.getSnapshot().origin).toEqual(origin);
    expect(engine.load).not.toHaveBeenCalled();
  });
});

/** A `localStorage` stand-in holding `entries`, read back as JSON. */
function memoryPersist(entries: Record<string, unknown> = {}) {
  const data = new Map(
    Object.entries(entries).map(([key, value]) => [key, JSON.stringify(value)])
  );
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
    read: (key: string): unknown => {
      const raw = data.get(key);
      return raw === undefined ? undefined : JSON.parse(raw);
    },
  };
}

describe("keeping the queue", () => {
  afterEach(() => jest.useRealTimers());

  const keeping = DEFAULT_PLAYER_INITIAL;
  const QUEUE_KEY = "music_player_queue";

  /** A version of its own track, which the queue keeps by its ids. */
  const versioned = (id: number): MusicPlayerTrack => ({
    ...numbered(id),
    ownerId: 100 + id,
    trackAudio: { id: 200 + id, version: 1, isPrimary: true },
  });
  const [a, b, c] = [versioned(1), versioned(2), versioned(3)];
  const kept = (track: MusicPlayerTrack): StoredQueueEntry => ({
    kind: "version",
    trackId: track.ownerId,
    trackAudioId: track.trackAudio!.id,
  });

  /** Resolves each kept entry back to the track it was kept from. */
  const resolveFrom =
    (tracks: MusicPlayerTrack[]) => (entries: StoredQueueEntry[]) =>
      Promise.resolve(
        entries.map(
          (entry) =>
            tracks.find(
              (track) =>
                entry.kind === "version" &&
                track.trackAudio?.id === entry.trackAudioId
            ) ?? null
        )
      );

  it("persists queue entries/position only when persistQueue is on, forgets when turned off, and never overwrites before restore", () => {
    jest.useFakeTimers();
    const offPersist = memoryPersist();
    const notKeeping = withPlayback({ persistQueue: false });
    const off = fakeEngine({ initial: notKeeping, persist: offPersist });
    off.store.restoreQueue();
    off.store.actions.playNow([a, b]);
    jest.advanceTimersByTime(1000);
    expect(offPersist.read(QUEUE_KEY)).toBeUndefined();

    const unmountedPersist = memoryPersist({
      [QUEUE_KEY]: { entries: [kept(a)], pos: 0 },
    });
    fakeEngine({ initial: keeping, persist: unmountedPersist });
    jest.advanceTimersByTime(1000);
    expect(unmountedPersist.read(QUEUE_KEY)).toEqual({
      entries: [kept(a)],
      pos: 0,
    });

    const persist = memoryPersist();
    const { store } = fakeEngine({ initial: keeping, persist });
    store.restoreQueue();
    store.actions.playNow([a, b, c], 1);
    jest.advanceTimersByTime(1000);
    expect(persist.read(QUEUE_KEY)).toEqual({
      entries: [kept(a), kept(b), kept(c)],
      pos: 1,
    });

    store.actions.next();
    jest.advanceTimersByTime(1000);
    expect(persist.read(QUEUE_KEY)).toMatchObject({ pos: 2 });

    store.setPolicy(notKeeping.policy);
    jest.advanceTimersByTime(1000);
    expect(persist.read(QUEUE_KEY)).toBeUndefined();
  });

  it("round-trips the queue stopped, dropping unresolvable entries and holding position on what remains", async () => {
    const persist = memoryPersist();
    const first = fakeEngine({ initial: keeping, persist });
    first.store.restoreQueue();
    first.store.actions.playNow([a, b, c], 1);
    await waitFor(() => expect(persist.read(QUEUE_KEY)).toBeDefined());

    const reloaded = fakeEngine({
      initial: keeping,
      persist,
      resolveQueue: resolveFrom([a, b, c]),
    });
    reloaded.store.restoreQueue();
    await waitFor(() => expect(reloaded.store.getSnapshot().current).toBe(b));
    expect(
      reloaded.store.getSnapshot().upcoming.map((entry) => entry.track)
    ).toEqual([c]);
    expect(reloaded.engine.load).toHaveBeenLastCalledWith(
      {
        src: mediaProxyUrl(b.asset.assetPath),
        assetId: b.asset.id,
      },
      { defer: true }
    );
    expect(reloaded.engine.play).not.toHaveBeenCalled();

    const partial = fakeEngine({
      initial: keeping,
      persist,
      resolveQueue: resolveFrom([a, c]),
    });
    partial.store.restoreQueue();
    await waitFor(() => expect(partial.store.getSnapshot().current).toBe(c));
    expect(partial.store.getSnapshot().upcoming).toEqual([]);
    await waitFor(() =>
      expect(persist.read(QUEUE_KEY)).toEqual({
        entries: [kept(a), kept(c)],
        pos: 1,
      })
    );
  });

  it("comes back paused where the track had got to, never playing by itself", async () => {
    const persist = memoryPersist();
    const first = fakeEngine({ initial: keeping, persist });
    first.store.restoreQueue();
    first.store.actions.playNow([a, b]);
    first.engine.time = 73;
    first.store.keepNow();

    const reload = async () => {
      const fake = fakeEngine({
        initial: keeping,
        persist,
        resolveQueue: resolveFrom([a, b]),
      });
      fake.store.restoreQueue();
      await waitFor(() => expect(fake.store.getSnapshot().current).toBe(a));
      return fake;
    };

    // Reloaded again before the source is in, it still knows the place.
    (await reload()).store.keepNow();

    const { store, engine, events } = await reload();
    events().duration(180);
    expect(engine.seek).toHaveBeenLastCalledWith(73);
    expect(store.getProgress()).toBe(73);
    expect(engine.play).not.toHaveBeenCalled();
    expect(store.getSnapshot().isPlaying).toBe(false);
  });

  it("starts the next track from its beginning when the one playing is gone", async () => {
    const persist = memoryPersist({
      [QUEUE_KEY]: { entries: [kept(a), kept(b)], pos: 0 },
      music_player_position: { assetId: a.asset.id, seconds: 73 },
    });
    const { store, engine, events } = fakeEngine({
      initial: keeping,
      persist,
      resolveQueue: resolveFrom([b]),
    });
    store.restoreQueue();
    await waitFor(() => expect(store.getSnapshot().current).toBe(b));
    events().duration(180);
    expect(engine.seek).not.toHaveBeenCalled();
  });

  it("keeps what it had when the queue could not be read at all", async () => {
    const stored = { entries: [kept(a)], pos: 0 };
    const persist = memoryPersist({ [QUEUE_KEY]: stored });
    const { store } = fakeEngine({
      initial: keeping,
      persist,
      resolveQueue: () => Promise.reject(new Error("offline")),
    });
    store.restoreQueue();
    await Promise.resolve();
    await Promise.resolve();
    store.keepNow();
    expect(persist.read(QUEUE_KEY)).toEqual(stored);
  });

  it("offers back a kept hand-built queue the listener played over before it was read", async () => {
    const persist = memoryPersist({
      [QUEUE_KEY]: { entries: [kept(a), kept(b)], pos: 0, byHand: true },
    });
    const { store } = fakeEngine({
      initial: keeping,
      persist,
      resolveQueue: resolveFrom([a, b]),
    });
    const notices: PlayerNotice[] = [];
    store.subscribeNotices((notice) => notices.push(notice));
    store.restoreQueue();
    store.actions.playNow([c]);

    await waitFor(() => expect(notices).toHaveLength(1));
    const [notice] = notices;
    if (notice?.kind !== "replaced") throw new Error("not offered back");
    notice.undo();
    expect(store.getSnapshot().current).toBe(a);
  });

  it("leaves alone a queue the listener started while the kept one resolved", async () => {
    let resolve!: (tracks: (MusicPlayerTrack | null)[]) => void;
    const persist = memoryPersist({
      [QUEUE_KEY]: { entries: [kept(a)], pos: 0 },
    });
    const { store } = fakeEngine({
      initial: keeping,
      persist,
      resolveQueue: () => new Promise((settle) => (resolve = settle)),
    });
    store.restoreQueue();

    store.actions.playNow([c]);
    resolve([a]);
    await Promise.resolve();
    await Promise.resolve();

    expect(store.getSnapshot().current).toBe(c);
  });
});

describe("cue", () => {
  const [a, b, c] = [numbered(1), numbered(2), numbered(3)];
  const srcOf = (item: MusicPlayerTrack) =>
    expect.objectContaining({ assetId: item.asset.id });

  it("puts a track at the moment without playing it, keeping the paused queue around it", () => {
    const { store, engine, events } = fakeEngine();
    store.restoreQueue();
    store.actions.playNow([a, b]);
    events().play();
    events().pause();
    engine.play.mockClear();

    store.actions.cue(c, 74);
    expect(store.getSnapshot().current).toBe(c);
    expect(store.getSnapshot().upcoming.map(({ track }) => track)).toEqual([b]);
    expect(engine.load).toHaveBeenLastCalledWith(srcOf(c));
    events().duration(200);
    expect(engine.seek).toHaveBeenLastCalledWith(74);
    expect(engine.play).not.toHaveBeenCalled();

    store.actions.cue(b, 5);
    expect(store.getSnapshot().current).toBe(b);
    expect(store.getSnapshot().upcoming).toEqual([]);
  });

  it("starts a queue of its own when there is none", () => {
    const { store, engine } = fakeEngine();
    store.restoreQueue();
    store.actions.cue(a, 12);
    expect(store.getSnapshot().current).toBe(a);
    expect(engine.play).not.toHaveBeenCalled();
  });

  it("moves a paused track to another of its versions in place", () => {
    const { store, events } = fakeEngine();
    store.restoreQueue();
    const latest = {
      ...a,
      trackAudio: { id: 903, version: 10, isPrimary: true },
    };
    const earlier = {
      ...a,
      asset: { ...a.asset, id: 901 },
      trackAudio: { id: 902, version: 9, isPrimary: false },
    };
    store.actions.playNow([latest, b]);
    events().play();
    events().pause();

    store.actions.cue(earlier, 12);
    expect(store.getSnapshot().current).toBe(earlier);
    expect(store.getSnapshot().upcoming.map(({ track }) => track)).toEqual([b]);
    store.actions.prev();
    expect(store.getSnapshot().current).toBe(earlier);
  });

  it("moves within the track that is playing, and leaves another one playing alone", () => {
    const { store, engine, events } = fakeEngine();
    store.restoreQueue();
    store.actions.playNow([a]);
    events().play();
    events().duration(200);

    store.actions.cue(b, 30);
    expect(store.getSnapshot().current).toBe(a);
    expect(engine.seek).not.toHaveBeenCalledWith(30);

    store.actions.cue(a, 40);
    expect(engine.seek).toHaveBeenLastCalledWith(40);
  });

  it("waits for the queue of the last visit rather than taking its place", async () => {
    let resolve!: (tracks: (MusicPlayerTrack | null)[]) => void;
    const persist = memoryPersist({
      music_player_queue: {
        entries: [{ kind: "version", trackId: 101, trackAudioId: 201 }],
        pos: 0,
      },
    });
    const { store } = fakeEngine({
      initial: withPlayback({ persistQueue: true }),
      persist,
      resolveQueue: () => new Promise((settle) => (resolve = settle)),
    });

    store.actions.cue(b, 30);
    store.restoreQueue();
    expect(store.getSnapshot().current).toBeNull();

    resolve([a]);
    await waitFor(() => expect(store.getSnapshot().current).toBe(b));
    store.actions.prev();
    expect(store.getSnapshot().current).toBe(a);
  });
});

describe("crossfade", () => {
  afterEach(() => jest.useRealTimers());

  const [first, second, third] = [numbered(1), numbered(2), numbered(3)];
  const sourceOf = (item: MusicPlayerTrack) => ({
    src: mediaProxyUrl(item.asset.assetPath),
    assetId: item.asset.id,
  });

  /**
   * `tracks` loaded and playing the first of them, `duration` seconds long,
   * under a crossfade of `seconds`.
   */
  function playingUnder(
    seconds: number,
    { tracks = [first, second], duration = 180, ...playback } = {} as {
      tracks?: MusicPlayerTrack[];
      duration?: number;
    } & Partial<PlaybackPolicy>
  ) {
    jest.useFakeTimers();
    const context = fakeEngine({
      initial: withPlayback({ crossfadeSeconds: seconds, ...playback }),
    });
    context.store.actions.playNow(tracks);
    context.events().play();
    context.events().duration(duration);
    return context;
  }

  it("prepares next only when crossfade is set and leaves normal end-of-track cut intact when 0", () => {
    const off = playingUnder(0);
    off.engine.time = 179.9;
    jest.advanceTimersByTime(200_000);
    expect(off.engine.crossfade).not.toHaveBeenCalled();
    expect(off.engine.prepareNext).not.toHaveBeenCalled();

    off.events().ended();
    expect(off.engine.load).toHaveBeenLastCalledWith(sourceOf(second));
    expect(off.store.getSnapshot().current).toBe(second);

    const on = playingUnder(3);
    expect(on.engine.prepareNext).toHaveBeenLastCalledWith(sourceOf(second));
  });

  it("triggers crossfade at the overlap point, re-arms if playhead lags, and arms the next track's fade", () => {
    const { store, engine, events } = playingUnder(3, {
      tracks: [first, second, third],
    });

    engine.time = 170;
    jest.advanceTimersByTime(177_000);
    expect(engine.crossfade).not.toHaveBeenCalled();

    engine.time = 177;
    jest.advanceTimersByTime(7_000);
    expect(engine.crossfade).toHaveBeenCalledWith(sourceOf(second), 3);
    expect(store.getSnapshot()).toMatchObject({
      current: second,
      duration: 0,
      isPlaying: true,
    });
    expect(store.getProgress()).toBe(0);
    expect(engine.load).not.toHaveBeenLastCalledWith(sourceOf(second));
    expect(engine.prepareNext).toHaveBeenLastCalledWith(sourceOf(third));

    engine.time = 0;
    events().duration(60);
    engine.time = 57;
    jest.advanceTimersByTime(57_000);
    expect(engine.crossfade).toHaveBeenLastCalledWith(sourceOf(third), 3);
  });

  it("clamps crossfade for remaining time, short tracks, and scales by playback speed", () => {
    const sought = playingUnder(5);
    sought.engine.time = 178;
    sought.store.actions.seek(178);
    jest.advanceTimersByTime(1);
    expect(sought.engine.crossfade).toHaveBeenCalledWith(sourceOf(second), 2);

    const short = playingUnder(10, { duration: 8 });
    short.engine.time = 4;
    jest.advanceTimersByTime(4_000);
    expect(short.engine.crossfade).toHaveBeenCalledWith(sourceOf(second), 4);

    const fast = playingUnder(3);
    fast.store.actions.setLabMode("linked");
    fast.store.actions.setSpeed(2);
    fast.engine.time = 174;
    jest.advanceTimersByTime(87_000);
    expect(fast.engine.crossfade).toHaveBeenCalledWith(sourceOf(second), 3);
  });

  it("holds crossfade while paused, resumes on play, and responds to live crossfade policy updates", () => {
    const paused = playingUnder(3);
    paused.events().pause();
    paused.engine.time = 177;
    jest.advanceTimersByTime(200_000);
    expect(paused.engine.crossfade).not.toHaveBeenCalled();
    paused.events().play();
    jest.advanceTimersByTime(1);
    expect(paused.engine.crossfade).toHaveBeenCalled();

    const live = playingUnder(0);
    live.store.setPolicy({
      playback: { ...DEFAULT_PLAYBACK, crossfadeSeconds: 4 },
      lab: DEFAULT_LAB_POLICY,
    });
    live.engine.time = 176;
    jest.advanceTimersByTime(176_000);
    expect(live.engine.crossfade).toHaveBeenCalledWith(sourceOf(second), 4);
  });

  it("falls back to normal cut when engine refuses crossfade, and retries on a later play", () => {
    const { store, engine, events } = playingUnder(3, {
      tracks: [first, second, first, third],
    });
    engine.crossfade.mockReturnValue(false);

    engine.time = 177;
    jest.advanceTimersByTime(177_000);
    expect(store.getSnapshot().current).toBe(first);
    jest.advanceTimersByTime(10_000);
    expect(engine.crossfade).toHaveBeenCalledTimes(1);

    events().ended();
    expect(engine.load).toHaveBeenLastCalledWith(sourceOf(second));
    events().play();
    events().duration(180);
    events().ended();
    events().play();
    events().duration(180);
    engine.time = 177;
    jest.advanceTimersByTime(177_000);

    expect(engine.crossfade).toHaveBeenCalledTimes(2);
    expect(engine.crossfade).toHaveBeenLastCalledWith(sourceOf(third), 3);
  });

  it("never crossfades out of last track, repeat-one, repeat-all single file, or active compare", () => {
    const last = playingUnder(3, { tracks: [first] });
    const one = playingUnder(3, { repeat: "one" });
    const again = playingUnder(3, { tracks: [first], repeat: "all" });
    const comparing = playingUnder(3);
    comparing.store.actions.startCompare(third);

    for (const { engine } of [last, one, again, comparing]) {
      engine.time = 179;
      jest.advanceTimersByTime(200_000);
      expect(engine.crossfade).not.toHaveBeenCalled();
    }
    expect(comparing.engine.prepareNext).toHaveBeenLastCalledWith(null);
  });
});

/** The default initial with `patch` over the Lab policy. */
const withLab = (patch: Partial<typeof DEFAULT_LAB_POLICY>) =>
  playerInitial({
    playback: DEFAULT_PLAYBACK,
    lab: { ...DEFAULT_LAB_POLICY, ...patch },
  });

describe("Lab policy", () => {
  afterEach(() => jest.useRealTimers());

  it("honors releaseDelayMs and keepEngaged", () => {
    jest.useFakeTimers();
    const timed = fakeEngine({ initial: withLab({ releaseDelayMs: 500 }) });
    timed.store.actions.setAudition({ dim: true });
    timed.store.actions.setAudition({ dim: false });
    jest.advanceTimersByTime(499);
    expect(timed.lab.release).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    expect(timed.lab.release).toHaveBeenCalledTimes(1);

    const kept = fakeEngine({ initial: withLab({ keepEngaged: true }) });
    kept.store.actions.setAudition({ dim: true });
    kept.store.actions.setAudition({ dim: false });
    jest.advanceTimersByTime(DEFAULT_LAB_POLICY.releaseDelayMs * 10);
    expect(kept.lab.engage).toHaveBeenCalled();
    expect(kept.lab.release).not.toHaveBeenCalled();
  });

  it("clamps speed/pitch to policy ranges and updates normaliseTargetLufs live", () => {
    const { store, lab } = fakeEngine({
      initial: withLab({
        speedRange: { min: 0.75, max: 1.25 },
        pitchRange: { min: -3, max: 3 },
        normaliseTargetLufs: -16,
      }),
    });

    store.actions.setSpeed(2);
    store.actions.setPitch(-12);
    expect(store.getSnapshot().lab.settings).toMatchObject({
      speed: 1.25,
      pitch: -3,
    });

    store.actions.setEqBand(0, { hz: 0, q: 0, gainDb: 999 });
    const clampedBand = store.getSnapshot().lab.settings.rack.eq.bands[0]!;
    expect(clampedBand.hz).toBeGreaterThanOrEqual(20);
    expect(clampedBand.q).toBeGreaterThan(0);
    expect(clampedBand.gainDb).toBeLessThanOrEqual(24);

    const version = {
      ...track,
      trackAudio: { id: 1, version: 1, isPrimary: true, lufs: -9 },
    };
    store.actions.playNow([version]);
    expect(lab.set).toHaveBeenLastCalledWith(expect.anything(), {
      lufs: -9,
      targetLufs: -16,
    });

    store.setPolicy({
      playback: DEFAULT_PLAYBACK,
      lab: { ...DEFAULT_LAB_POLICY, normaliseTargetLufs: -23 },
    });
    expect(lab.set).toHaveBeenLastCalledWith(expect.anything(), {
      lufs: -9,
      targetLufs: -23,
    });
  });

  describe("per-project target", () => {
    const shellTarget = -16;
    const inProject = (
      projectId: number,
      asset: MusicPlayerTrack["asset"]
    ) => ({
      ...track,
      asset: { ...asset, assetPath: `./static/assets/${asset.name}` },
      projectId,
      trackAudio: { id: asset.id, version: 1, isPrimary: true, lufs: -9 },
    });
    const first = inProject(1, track.asset);
    const second = inProject(2, trackB.asset);
    const targets: Record<number, number | null> = { 1: -20, 2: -12 };
    const resolver = () =>
      mock(async (projectId: number) => targets[projectId] ?? null);
    const start = (
      resolveProjectTarget: ReturnType<typeof resolver> | undefined
    ) =>
      fakeEngine({
        initial: withLab({ normaliseTargetLufs: shellTarget }),
        resolveProjectTarget,
      });

    it("resolves a project's target into Lab, snapshot, and bounce name, overriding shell changes", async () => {
      const runBounce = mock(() => new Promise(() => {}));
      const { lab } = fakeEngine();
      const store = createPlayerStore({
        createEngine: () => ({ ...silentEngine, lab }),
        runBounce:
          runBounce as unknown as typeof import("@/lib/dsp/bounce").bounce,
        bounceDeps: () => ({}) as unknown as BounceDeps,
        initial: withLab({ normaliseTargetLufs: shellTarget }),
        resolveProjectTarget: resolver(),
      });

      expect(store.getSnapshot().lab.targetLufs).toBe(shellTarget);
      store.actions.playNow([first]);
      expect(lab.set).toHaveBeenLastCalledWith(DEFAULT_LAB, {
        lufs: -9,
        targetLufs: shellTarget,
      });

      await waitFor(() => expect(store.getSnapshot().lab.targetLufs).toBe(-20));
      expect(lab.set).toHaveBeenLastCalledWith(DEFAULT_LAB, {
        lufs: -9,
        targetLufs: -20,
      });

      // Shell target changes do not overwrite a resolved project target.
      store.setPolicy({
        playback: DEFAULT_PLAYBACK,
        lab: { ...DEFAULT_LAB_POLICY, normaliseTargetLufs: -23 },
      });
      expect(store.getSnapshot().lab.targetLufs).toBe(-20);

      store.actions.setAudition({ normalise: true });
      store.actions.bounce();
      const [input] = runBounce.mock.calls[0] as unknown as [
        { name: string; loudness: { targetLufs: number } },
      ];
      expect(input.loudness.targetLufs).toBe(-20);
      expect(input.name).toContain("−20 LUFS");

      // Tracks without a project fall back to the live shell target.
      store.actions.playNow([{ ...first, projectId: undefined }]);
      expect(store.getSnapshot().lab.targetLufs).toBe(-23);
    });

    it("switches and caches targets across projects and learns projectId from metadata", async () => {
      const read = resolver();
      const { store, lab } = start(read);

      store.actions.playNow([first, second]);
      await waitFor(() =>
        expect(lab.set).toHaveBeenLastCalledWith(DEFAULT_LAB, {
          lufs: -9,
          targetLufs: -20,
        })
      );
      store.actions.next();
      await waitFor(() =>
        expect(lab.set).toHaveBeenLastCalledWith(DEFAULT_LAB, {
          lufs: -9,
          targetLufs: -12,
        })
      );
      store.actions.prev();
      expect(lab.set).toHaveBeenLastCalledWith(DEFAULT_LAB, {
        lufs: -9,
        targetLufs: -20,
      });
      expect(read).toHaveBeenCalledTimes(2);

      const { getMusicPlayerMetadata } =
        await import("@/actions/player-metadata");
      (getMusicPlayerMetadata as ReturnType<typeof mock>).mockResolvedValue({
        projectId: 1,
      });
      const meta = start(resolver());
      meta.store.actions.playNow([
        { ...first, projectId: undefined, metadataResolved: false },
      ]);
      await waitFor(() =>
        expect(meta.lab.set).toHaveBeenLastCalledWith(DEFAULT_LAB, {
          lufs: -9,
          targetLufs: -20,
        })
      );
    });

    it("drops an async target answer for a track that is no longer playing", async () => {
      const answers = new Map<number, (target: number) => void>();
      const read = mock(
        (projectId: number) =>
          new Promise<number | null>((resolve) =>
            answers.set(projectId, resolve)
          )
      );
      const { store, lab } = start(read);

      store.actions.playNow([first, second]);
      store.actions.next();
      answers.get(1)?.(-20);
      await Promise.resolve();
      await Promise.resolve();

      expect(lab.set).toHaveBeenLastCalledWith(DEFAULT_LAB, {
        lufs: -9,
        targetLufs: shellTarget,
      });
    });

    it("keeps the shell target when resolver is missing, returns null, or track has no project", async () => {
      const nullRead = mock(async () => null);
      const failed = start(nullRead);
      failed.store.actions.playNow([first]);
      await waitFor(() => expect(nullRead).toHaveBeenCalledTimes(1));
      await Promise.resolve();
      expect(failed.lab.set).toHaveBeenLastCalledWith(DEFAULT_LAB, {
        lufs: -9,
        targetLufs: shellTarget,
      });

      const noProjectRead = resolver();
      const noProject = start(noProjectRead);
      noProject.store.actions.playNow([{ ...first, projectId: undefined }]);
      expect(noProjectRead).not.toHaveBeenCalled();

      const noResolver = start(undefined);
      noResolver.store.actions.playNow([first]);
      expect(noResolver.lab.set).toHaveBeenLastCalledWith(DEFAULT_LAB, {
        lufs: -9,
        targetLufs: shellTarget,
      });
    });
  });
});

describe("compare mode", () => {
  const versionA: MusicPlayerTrack = {
    ...track,
    trackAudio: { id: 11, version: 3, isPrimary: true, lufs: -9 },
  };
  const versionB: MusicPlayerTrack = {
    ...trackB,
    trackAudio: { id: 12, version: 4, isPrimary: false, lufs: -15 },
  };
  const diff: TrackAudioDiff = {
    fromId: 11,
    toId: 12,
    aligned: true,
    offsetMs: 1500,
    change: [0, 0.5],
    loudnessDelta: [],
    summary: { changedSeconds: 1, changedShare: 0.5, loudestChange: null },
    analysisVersion: 2,
  };

  afterEach(() => jest.useRealTimers());

  /** A comparison of v3 against v4 over a fake Lab, its diff read held until `answer`. */
  function comparing() {
    let answer!: (diff: TrackAudioDiff | null) => void;
    const fetchDiff = mock<
      (id: number, otherId: number) => Promise<TrackAudioDiff | null>
    >(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        })
    );
    const context = fakeEngine({ fetchDiff });
    context.store.actions.playNow([versionA]);
    context.store.actions.startCompare(versionB);
    return {
      ...context,
      fetchDiff,
      answer: async (value: TrackAudioDiff | null) => {
        answer(value);
        await new Promise((resolve) => setTimeout(resolve, 0));
      },
      engineReady: () => context.events().compareState?.({ phase: "ready" }),
    };
  }

  it("engages Lab, reports preparing progress without replacing compare ref, and aligns B from diff or 0", async () => {
    const { store, lab, events, fetchDiff, answer } = comparing();

    expect(lab.engage).toHaveBeenCalled();
    expect(lab.compare.start).toHaveBeenCalledWith({
      src: mediaProxyUrl(versionB.asset.assetPath),
      assetId: versionB.asset.id,
    });
    expect(store.getSnapshot().current?.asset.id).toBe(versionA.asset.id);
    const before = store.getSnapshot().compare;
    expect(before).toMatchObject({
      active: "a",
      phase: "preparing",
      diff: null,
    });

    events().compareState?.({ phase: "preparing", fraction: 0.624 });
    expect(store.getSnapshot().compareProgress).toBe(0.62);
    expect(store.getSnapshot().compare).toBe(before);

    await answer(diff);
    expect(fetchDiff).toHaveBeenCalledTimes(1);
    expect(fetchDiff).toHaveBeenCalledWith(11, 12);
    expect(lab.compare.align).toHaveBeenCalledWith(1.5);
    expect(store.getSnapshot().compare?.diff).toEqual(diff);

    const unaligned = comparing();
    await unaligned.answer({ ...diff, aligned: false, offsetMs: null });
    expect(unaligned.lab.compare.align).toHaveBeenCalledWith(0);

    const missing = comparing();
    await missing.answer(null);
    expect(missing.lab.compare.align).toHaveBeenCalledWith(0);
    expect(missing.store.getSnapshot().compare?.diff).toBeNull();
  });

  it("waits for both Lab and diff before ready, then swaps with matched or unity gains", async () => {
    const { store, lab, answer, engineReady } = comparing();
    const [gainA, gainB] = matchGains(-9, -15);
    expect(lab.compare.route).toHaveBeenLastCalledWith("a", {
      a: gainA,
      b: gainB,
    });

    store.actions.swapCompare();
    expect(store.getSnapshot().compare?.active).toBe("a");

    engineReady();
    expect(store.getSnapshot().compare?.phase).toBe("preparing");
    await answer(diff);
    expect(store.getSnapshot().compare?.phase).toBe("ready");

    store.actions.swapCompare();
    expect(store.getSnapshot().compare?.active).toBe("b");
    expect(lab.compare.route.mock.calls.at(-1)?.[0]).toBe("b");
    expect(store.getSnapshot().current?.asset.id).toBe(versionA.asset.id);

    store.actions.setCompareMatched(false);
    expect(lab.compare.route).toHaveBeenLastCalledWith("b", { a: 1, b: 1 });
  });

  it("ends on A keeping A, and ends on B promoting B without reloading", async () => {
    const keepA = comparing();
    keepA.engineReady();
    await keepA.answer(diff);
    keepA.store.actions.endCompare();
    expect(keepA.lab.compare.end).toHaveBeenCalledWith("a");
    expect(keepA.store.getSnapshot().compare).toBeNull();
    expect(keepA.store.getSnapshot().current?.asset.id).toBe(versionA.asset.id);

    const { store, lab, engine, answer, engineReady } = comparing();
    engineReady();
    await answer(diff);
    store.actions.swapCompare();
    const load = mock();
    engine.load = load;
    engine.time = 41.5;

    store.actions.endCompare();
    expect(lab.compare.end).toHaveBeenCalledWith("b");
    expect(store.getSnapshot().current?.asset.id).toBe(versionB.asset.id);
    expect(store.getProgress()).toBe(41.5);
    expect(load).not.toHaveBeenCalled();
    expect(lab.set).toHaveBeenLastCalledWith(DEFAULT_LAB, loudness(-15));

    store.actions.enqueue([trackNext]);
    expect(load).not.toHaveBeenCalled();
  });

  it("drops stale diffs after end, releases Lab on unavailable, and ends on queue advance", async () => {
    const dropped = comparing();
    dropped.store.actions.endCompare();
    await dropped.answer(diff);
    expect(dropped.lab.compare.align).not.toHaveBeenCalled();
    expect(dropped.store.getSnapshot().compare).toBeNull();

    jest.useFakeTimers();
    const unavailable = comparing();
    unavailable.events().compareState?.({
      phase: "unavailable",
      reason: "No memory",
      retryable: false,
    });
    jest.advanceTimersByTime(RELEASE_DELAY_MS);
    expect(unavailable.store.getSnapshot().compare).toMatchObject({
      phase: "unavailable",
      reason: "No memory",
      retryable: false,
    });
    expect(unavailable.lab.release).toHaveBeenCalledTimes(1);

    const retryable = comparing();
    retryable.events().compareState?.({
      phase: "unavailable",
      reason: "The file could not be downloaded",
      retryable: true,
    });
    expect(retryable.store.getSnapshot().compare).toMatchObject({
      phase: "unavailable",
      reason: "The file could not be downloaded",
      retryable: true,
    });
    retryable.store.actions.retryCompare();
    expect(retryable.store.getSnapshot().compare).toMatchObject({
      phase: "preparing",
      reason: null,
      retryable: false,
    });
    expect(retryable.lab.compare.start).toHaveBeenCalledTimes(2);
    // Repeated click while preparing is a no-op.
    retryable.store.actions.retryCompare();
    expect(retryable.lab.compare.start).toHaveBeenCalledTimes(2);

    const advanced = fakeEngine();
    advanced.store.actions.playNow([versionA, trackNext]);
    advanced.store.actions.startCompare(versionB);
    advanced.store.actions.next();
    expect(advanced.store.getSnapshot().compare).toBeNull();
    expect(advanced.lab.compare.end).toHaveBeenCalledWith("a");
  });

  it("playAt on A survives comparison while hearing A, and ends comparison while hearing B", async () => {
    const onA = comparing();
    onA.events().duration(120);
    onA.store.actions.playAt(versionA, 30);
    expect(onA.engine.seek).toHaveBeenCalledWith(30);
    expect(onA.store.getSnapshot().compare).toMatchObject({ active: "a" });
    expect(onA.lab.compare.end).not.toHaveBeenCalled();

    const onB = comparing();
    onB.engineReady();
    await onB.answer(diff);
    onB.store.actions.swapCompare();
    onB.events().duration(120);
    onB.store.actions.playAt(versionA, 30);
    expect(onB.store.getSnapshot().compare).toBeNull();
    expect(onB.lab.compare.end).toHaveBeenCalledWith("a");
    expect(onB.engine.seek).toHaveBeenCalledWith(30);
  });
});

describe("compare mode on a coarse pointer", () => {
  const versionA: MusicPlayerTrack = {
    ...track,
    trackAudio: { id: 11, version: 3, isPrimary: true, lufs: -9 },
  };
  const versionB: MusicPlayerTrack = {
    ...trackB,
    trackAudio: { id: 12, version: 4, isPrimary: false, lufs: -15 },
  };

  function coarse() {
    stubGlobal("window", {
      ...globalThis,
      matchMedia: (query: string) => ({
        matches: query === "(pointer: coarse)",
      }),
    });
  }

  it("runs comparison immediately on elements without Lab or diff fetch, and swaps/ends on elements", () => {
    jest.useFakeTimers();
    try {
      coarse();
      const fetchDiff = mock<
        (id: number, otherId: number) => Promise<TrackAudioDiff | null>
      >(async () => null);
      const { store, lab, compare } = fakeEngine({ fetchDiff });
      store.actions.playNow([versionA]);

      store.actions.startCompare(versionB);
      expect(lab.engage).not.toHaveBeenCalled();
      expect(lab.compare.start).not.toHaveBeenCalled();
      expect(fetchDiff).not.toHaveBeenCalled();
      expect(compare.start).toHaveBeenCalledWith({
        src: mediaProxyUrl(versionB.asset.assetPath),
        assetId: versionB.asset.id,
      });
      expect(store.getSnapshot().compare).toMatchObject({
        unmatched: true,
        matched: false,
        phase: "ready",
        diff: null,
      });

      store.actions.swapCompare();
      expect(compare.route).toHaveBeenLastCalledWith("b", { a: 1, b: 1 });
      expect(lab.compare.route).not.toHaveBeenCalled();

      store.actions.endCompare();
      jest.advanceTimersByTime(RELEASE_DELAY_MS);
      expect(compare.end).toHaveBeenCalledWith("b");
      expect(lab.compare.end).not.toHaveBeenCalled();
      expect(lab.engage).not.toHaveBeenCalled();
      expect(lab.release).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it("releases an already-engaged Lab immediately and refuses re-engagement while comparing", () => {
    coarse();
    const { store, lab } = fakeEngine();
    store.actions.playNow([versionA]);
    store.actions.pinLab(true);
    expect(lab.engage).toHaveBeenCalledTimes(1);

    store.actions.startCompare(versionB);
    expect(lab.release).toHaveBeenCalledTimes(1);
    expect(lab.engage).toHaveBeenCalledTimes(1);

    store.actions.pinLab(true);
    expect(lab.engage).toHaveBeenCalledTimes(1);
    expect(lab.release).toHaveBeenCalledTimes(1);
  });

  it("ends element comparison on track change or seek-while-hearing-B without touching Lab compare", () => {
    coarse();
    const { store, lab, compare } = fakeEngine();
    store.actions.playNow([versionA, trackNext]);
    store.actions.startCompare(versionB);
    store.actions.swapCompare();

    store.actions.next();
    expect(store.getSnapshot().compare).toBeNull();
    expect(compare.end).toHaveBeenCalledWith("a");
    expect(lab.compare.end).not.toHaveBeenCalled();

    const onB = fakeEngine();
    onB.store.actions.playNow([versionA]);
    onB.store.actions.startCompare(versionB);
    onB.store.actions.swapCompare();
    onB.events().duration(120);
    onB.store.actions.playAt(versionA, 30);
    expect(onB.store.getSnapshot().compare).toBeNull();
    expect(onB.compare.end).toHaveBeenCalledWith("a");
    expect(onB.lab.compare.end).not.toHaveBeenCalled();
  });
});

describe("spectrum subscription", () => {
  /** The parts of `AudioContext` the engine's `requestAnalysis` path touches. */
  function stubAudioContext() {
    const param = () => ({
      value: 0,
      setValueAtTime() {},
      cancelScheduledValues() {},
      linearRampToValueAtTime() {},
    });
    class FakeContext {
      state = "running";
      currentTime = 0;
      destination = {};
      audioWorklet = { addModule: () => Promise.resolve() };
      resume() {
        return Promise.resolve();
      }
      close() {
        return Promise.resolve();
      }
      createGain() {
        return { gain: param(), connect() {} };
      }
      createAnalyser() {
        return { connect() {} };
      }
      createMediaElementSource() {
        return { connect() {} };
      }
    }
    stubGlobal("window", { AudioContext: FakeContext });
  }

  /** Captures the worklet nodes `attachMeters` creates, so a test can post to them. */
  function stubWorkletNodes() {
    const nodes: {
      port: { onmessage: ((event: MessageEvent) => void) | null };
    }[] = [];
    stubGlobal(
      "AudioWorkletNode",
      class {
        port: { onmessage: ((event: MessageEvent) => void) | null } = {
          onmessage: null,
        };
        constructor() {
          nodes.push(this);
        }
      }
    );
    return nodes;
  }

  it("fans a spectrum frame to two listeners and stops after unsubscribe", async () => {
    stubAudioContext();
    const nodes = stubWorkletNodes();
    const store = createPlayerStore();

    store.actions.requestAnalysis();
    // `attachMeters` compiles the real `dsp.wasm` (`compileDsp`) before it
    // creates a node, which is genuine I/O rather than a microtask — a fixed
    // number of ticks is not a reliable wait for it.
    await waitFor(() => expect(nodes.length).toBeGreaterThan(0), {
      timeout: 15000,
    });

    const heard: [string, Float32Array][] = [];
    const other: [string, Float32Array][] = [];
    const unsubscribe = store.subscribeSpectrum((side, db) =>
      heard.push([side, db])
    );
    store.subscribeSpectrum((side, db) => other.push([side, db]));

    const db = new Float32Array([1, 2, 3]);
    nodes[0]!.port.onmessage!({
      data: { type: "spectrum", db },
    } as MessageEvent);

    expect(heard).toEqual([["a", db]]);
    expect(other).toEqual([["a", db]]);

    unsubscribe();
    nodes[0]!.port.onmessage!({
      data: { type: "spectrum", db },
    } as MessageEvent);

    expect(heard).toHaveLength(1);
    expect(other).toHaveLength(2);
  });
});

describe("matchGains", () => {
  it("attenuates the louder side by dB ratio and returns unity for equal or unknown loudness", () => {
    expect(matchGains(-14, -14)).toEqual([1, 1]);
    expect(matchGains(null, -14)).toEqual([1, 1]);
    expect(matchGains(-14, undefined)).toEqual([1, 1]);
    expect(matchGains(null, null)).toEqual([1, 1]);

    const [aLouder, bRef] = matchGains(-8, -14);
    expect(bRef).toBe(1);
    expect(aLouder).toBeCloseTo(Math.pow(10, -6 / 20));

    const [aRef, bLouder] = matchGains(-14, -8);
    expect(aRef).toBe(1);
    expect(bLouder).toBeCloseTo(Math.pow(10, -6 / 20));
  });
});

describe("bounce action", () => {
  const trackWithProject: MusicPlayerTrack = {
    ...track,
    projectId: 5,
    trackAudio: { id: 11, version: 2, isPrimary: true, lufs: -12 },
  };

  function setup() {
    const lab = {
      engage: mock(),
      retry: mock(),
      release: mock(),
      set: mock(),
      setEqCurve: mock(),
      curve: [1, 2, 3] as number[] | null,
      compare: { start: mock(), align: mock(), route: mock(), end: mock() },
    };
    const engine: AudioEngine = { ...silentEngine, lab };
    const runBounce = mock();
    const runUploadBounce = mock();
    const store = createPlayerStore({
      createEngine: () => engine,
      runBounce:
        runBounce as unknown as typeof import("@/lib/dsp/bounce").bounce,
      runUploadBounce:
        runUploadBounce as unknown as typeof import("@/lib/dsp/bounce").uploadBounce,
      bounceDeps: () => ({}) as unknown as BounceDeps,
    });
    return { store, lab, runBounce, runUploadBounce };
  }

  it("renders with current settings/curve without disturbing lab ref, and ignores progress after track change", () => {
    const { store, runBounce, runUploadBounce } = setup();
    const other: MusicPlayerTrack = {
      ...trackWithProject,
      asset: {
        ...trackWithProject.asset,
        id: 21,
        assetPath: "./static/assets/other.wav",
      },
    };
    store.actions.playNow([trackWithProject, other]);
    const labBefore = store.getSnapshot().lab;
    let reportProgress!: (status: { phase: string; fraction?: number }) => void;
    runBounce.mockImplementation(
      (_input, _deps, onProgress) =>
        new Promise(() => {
          reportProgress = onProgress;
        })
    );

    store.actions.bounce();
    expect(runBounce).toHaveBeenCalledTimes(1);
    expect(runUploadBounce).not.toHaveBeenCalled();
    expect(runBounce.mock.calls[0]![0]).toMatchObject({
      source: {
        src: mediaProxyUrl(trackWithProject.asset.assetPath),
        assetId: trackWithProject.asset.id,
      },
      settings: DEFAULT_LAB,
      loudness: loudness(-12),
      curve: [1, 2, 3],
      name: "take.wav — Lab bounce (v2).flac",
    });

    reportProgress({ phase: "rendering", fraction: 0.5 });
    expect(store.getSnapshot().bounce).toEqual({
      phase: "rendering",
      fraction: 0.5,
    });
    expect(store.getSnapshot().lab).toBe(labBefore);

    store.actions.next();
    expect(store.getSnapshot().bounce).toBeNull();
    reportProgress({ phase: "encoding" });
    expect(store.getSnapshot().bounce).toBeNull();
  });

  it("downloads with opt-in upload, uploads on demand to done, and releases the file afterward", async () => {
    const { store, runBounce, runUploadBounce } = setup();
    store.actions.playNow([trackWithProject]);
    const file = new File(
      [new Uint8Array(4)],
      "take.wav — Lab bounce (v2).flac",
      { type: "audio/flac" }
    );
    runBounce.mockResolvedValue(file);

    store.actions.bounce();
    await waitFor(() => {
      if (store.getSnapshot().bounce?.phase !== "downloaded")
        throw new Error("waiting");
    });
    expect(store.getSnapshot().bounce).toEqual({
      phase: "downloaded",
      name: "take.wav — Lab bounce (v2).flac",
      canUpload: true,
    });
    expect(runUploadBounce).not.toHaveBeenCalled();

    let reportUpload!: (fraction: number) => void;
    let resolveUpload!: (result: AddedBounce) => void;
    runUploadBounce.mockImplementation(
      (_input, _deps, onProgress) =>
        new Promise((resolve) => {
          reportUpload = onProgress;
          resolveUpload = resolve;
        })
    );

    store.actions.uploadBounce("version");
    expect(runUploadBounce.mock.calls[0]![0]).toEqual({
      file,
      projectId: 5,
      trackId: trackWithProject.ownerId,
      as: "version",
    });
    reportUpload(0.5);
    expect(store.getSnapshot().bounce).toEqual({
      phase: "uploading",
      fraction: 0.5,
    });

    resolveUpload({ id: 99, name: "attached.flac", version: 5 });
    await waitFor(() => {
      if (store.getSnapshot().bounce?.phase !== "done")
        throw new Error("waiting");
    });
    expect(store.getSnapshot().bounce).toEqual({
      phase: "done",
      assetId: 99,
      name: "attached.flac",
      version: 5,
    });

    store.actions.uploadBounce("version");
    expect(runUploadBounce).toHaveBeenCalledTimes(1);
  });

  it("keeps a downloaded bounce retryable on upload failure and reports render errors", async () => {
    const upload = setup();
    upload.store.actions.playNow([trackWithProject]);
    upload.runBounce.mockResolvedValue(
      new File([new Uint8Array(4)], "take.wav — Lab bounce (v2).flac", {
        type: "audio/flac",
      })
    );
    upload.runUploadBounce.mockResolvedValueOnce({ error: "Too large" });
    upload.runUploadBounce.mockResolvedValueOnce({
      id: 99,
      name: "attached.flac",
    });

    upload.store.actions.bounce();
    await waitFor(() => {
      if (upload.store.getSnapshot().bounce?.phase !== "downloaded")
        throw new Error("waiting");
    });
    upload.store.actions.uploadBounce("attachment");
    await waitFor(() => {
      if (upload.store.getSnapshot().bounce?.phase !== "failed")
        throw new Error("waiting");
    });
    expect(upload.store.getSnapshot().bounce).toEqual({
      phase: "failed",
      reason: "Too large",
      canUpload: true,
    });

    upload.store.actions.uploadBounce("attachment");
    await waitFor(() => {
      if (upload.store.getSnapshot().bounce?.phase !== "done")
        throw new Error("waiting");
    });
    expect(upload.runUploadBounce).toHaveBeenCalledTimes(2);

    const renderFail = setup();
    renderFail.store.actions.playNow([trackWithProject]);
    renderFail.runBounce.mockRejectedValue(new Error("Not enough memory"));
    renderFail.store.actions.bounce();
    await waitFor(() => {
      if (renderFail.store.getSnapshot().bounce?.phase !== "failed")
        throw new Error("waiting");
    });
    expect(renderFail.store.getSnapshot().bounce).toEqual({
      phase: "failed",
      reason: "Not enough memory",
    });
  });

  it("no-ops without a track, skips upload without a project, and drops downloaded file on track change", async () => {
    const idle = setup();
    idle.store.actions.bounce();
    expect(idle.runBounce).not.toHaveBeenCalled();
    expect(idle.lab.engage).not.toHaveBeenCalled();

    const noProject = setup();
    noProject.store.actions.playNow([track]);
    noProject.runBounce.mockResolvedValue(
      new File([new Uint8Array(4)], "take.wav — Lab bounce.flac", {
        type: "audio/flac",
      })
    );
    noProject.store.actions.bounce();
    await waitFor(() => {
      if (noProject.store.getSnapshot().bounce?.phase !== "downloaded")
        throw new Error("waiting");
    });
    expect(noProject.store.getSnapshot().bounce).toMatchObject({
      canUpload: false,
    });
    noProject.store.actions.uploadBounce("attachment");
    expect(noProject.runUploadBounce).not.toHaveBeenCalled();

    const switched = setup();
    const other: MusicPlayerTrack = {
      ...trackWithProject,
      asset: {
        ...trackWithProject.asset,
        id: 21,
        assetPath: "./static/assets/other.wav",
      },
    };
    switched.store.actions.playNow([trackWithProject, other]);
    switched.runBounce.mockResolvedValue(
      new File([new Uint8Array(4)], "take.wav — Lab bounce (v2).flac", {
        type: "audio/flac",
      })
    );
    switched.store.actions.bounce();
    await waitFor(() => {
      if (switched.store.getSnapshot().bounce?.phase !== "downloaded")
        throw new Error("waiting");
    });
    switched.store.actions.next();
    expect(switched.store.getSnapshot().bounce).toBeNull();
    switched.store.actions.uploadBounce("attachment");
    expect(switched.runUploadBounce).not.toHaveBeenCalled();
  });

  it("does not start a bounce while Lab bypass is active", () => {
    const { store, runBounce } = setup();
    store.actions.playNow([trackWithProject]);
    store.actions.setLabBypass(true);

    store.actions.bounce();
    expect(runBounce).not.toHaveBeenCalled();
    expect(store.getSnapshot().bounce).toBeNull();
  });
});

describe("load failure", () => {
  const source = { src: mediaProxyUrl(track.asset.assetPath), assetId: 7 };

  const other: MusicPlayerTrack = {
    ...trackB,
    asset: { ...trackB.asset, assetPath: "./static/assets/take-b.wav" },
  };

  function failing() {
    const context = fakeEngine();
    context.store.actions.playNow([track, other]);
    context.engine.load.mockClear();
    context.engine.play.mockClear();
    return context;
  }

  it("records errors for the current asset, stops playing, applies fallback message, and ignores stale assets", () => {
    const { store, events } = failing();
    events().play();

    events().error(8, "late");
    events().error(99, "unknown");
    expect(store.getSnapshot().loadError).toBeNull();

    events().error(7, "");
    expect(store.getSnapshot().isPlaying).toBe(false);
    expect(store.getSnapshot().loadError).toEqual({
      assetId: 7,
      message: "The audio failed to load",
    });

    events().error(7, "MEDIA_ELEMENT_ERROR: Format error");
    expect(store.getSnapshot().loadError?.message).toBe(
      "MEDIA_ELEMENT_ERROR: Format error"
    );
  });

  it("clears the error on valid metadata or track change, but keeps it through duration 0", () => {
    const { store, events } = failing();
    events().error(7, "boom");

    events().duration(0);
    expect(store.getSnapshot().loadError).not.toBeNull();

    events().duration(180);
    expect(store.getSnapshot().loadError).toBeNull();

    events().error(7, "boom");
    store.actions.next();
    expect(store.getSnapshot().loadError).toBeNull();
  });

  it("retry picks up where the track stopped, deduplicates in-flight retries, no-ops without error, and records retry failures", () => {
    const { store, engine, events } = failing();

    store.actions.retry();
    expect(engine.load).not.toHaveBeenCalled();

    events().duration(180);
    store.actions.seek(60);
    events().error(7, "first");
    engine.seek.mockClear();

    store.actions.retry();
    store.actions.retry();
    expect(engine.load).toHaveBeenCalledTimes(1);
    expect(engine.load).toHaveBeenCalledWith(source);
    expect(engine.play).toHaveBeenCalledTimes(1);
    expect(store.getSnapshot().loadError).toBeNull();

    // The retry fails too, before the reload got as far as its duration.
    events().error(7, "second");
    expect(store.getSnapshot().loadError?.message).toBe("second");
    expect(engine.seek).not.toHaveBeenCalled();

    store.actions.retry();
    events().duration(180);
    expect(engine.seek).toHaveBeenLastCalledWith(60);
  });

  it("togglePlay and play reload the active asset when loadError is set", () => {
    const { store, engine, events } = failing();

    events().error(7, "decode failed");
    expect(store.getSnapshot().loadError).toEqual({
      assetId: 7,
      message: "decode failed",
    });

    store.actions.togglePlay();
    expect(engine.load).toHaveBeenCalledTimes(1);
    expect(engine.load).toHaveBeenCalledWith(source);
    expect(engine.play).toHaveBeenCalledTimes(1);
    expect(store.getSnapshot().loadError).toBeNull();

    // Once cleared, a follow-up play() does not reload the source again.
    store.actions.play();
    expect(engine.load).toHaveBeenCalledTimes(1);
    expect(engine.play).toHaveBeenCalledTimes(2);

    // Direct play() also retries when a new loadError is active.
    events().error(7, "network error");
    store.actions.play();
    expect(engine.load).toHaveBeenCalledTimes(2);
    expect(engine.play).toHaveBeenCalledTimes(3);
    expect(store.getSnapshot().loadError).toBeNull();
  });
});

describe("Lab bypass", () => {
  afterEach(() => jest.useRealTimers());

  it("sends neutral settings without discarding tuned settings, restores on un-bypass, and clears on resetLab", () => {
    const { store, lab } = fakeEngine();
    store.actions.playNow([track]);
    store.actions.setSpeed(0.8);
    store.actions.setEqOn(true);
    const curve = Array.from({ length: 31 }, () => 2);
    store.actions.setEqCurve(curve);
    lab.set.mockClear();
    lab.setEqCurve.mockClear();

    store.actions.setLabBypass(true);
    expect(store.getSnapshot().lab.bypass).toBe(true);
    expect(store.getSnapshot().lab.settings.speed).toBe(0.8);
    expect(store.getSnapshot().lab.settings.rack.eq.on).toBe(true);
    expect(lab.set).toHaveBeenLastCalledWith(DEFAULT_LAB, loudness(null));
    expect(lab.setEqCurve).toHaveBeenLastCalledWith(null);

    store.actions.setLabBypass(false);
    expect(store.getSnapshot().lab.bypass).toBe(false);
    expect(lab.set).toHaveBeenLastCalledWith(
      store.getSnapshot().lab.settings,
      loudness(null)
    );
    expect(lab.setEqCurve).toHaveBeenLastCalledWith(curve);

    store.actions.setLabBypass(true);
    store.actions.resetLab();
    expect(store.getSnapshot().lab.bypass).toBe(false);
    expect(store.getSnapshot().lab.settings).toEqual(DEFAULT_LAB);
  });

  it("releases the Lab when bypassed and re-engages when un-bypassed", () => {
    jest.useFakeTimers();
    const { store, lab } = fakeEngine();
    store.actions.setAudition({ stereo: "mono" });
    expect(lab.engage).toHaveBeenCalledTimes(1);

    store.actions.setLabBypass(true);
    jest.advanceTimersByTime(RELEASE_DELAY_MS);
    expect(lab.release).toHaveBeenCalledTimes(1);

    store.actions.setLabBypass(false);
    expect(lab.engage).toHaveBeenCalledTimes(2);
  });

  it("destroy cancels pending debounced storage writes", () => {
    jest.useFakeTimers();
    const writes: [string, string][] = [];
    const storage = {
      getItem: () => null,
      setItem: (key: string, value: string) => {
        writes.push([key, value]);
      },
      removeItem: () => {},
    };
    const { store } = fakeEngine({ persist: storage });
    store.actions.setVolume(0.35);
    store.actions.setSpeed(1.25);

    store.destroy();
    jest.advanceTimersByTime(1000);

    expect(writes).toHaveLength(0);
  });

  it("coalesces syncPositionState and publish to rAF on drag updates while pushing to engine.lab.set immediately", () => {
    const frames = new Map<number, FrameRequestCallback>();
    let nextId = 1;
    const origRaf = globalThis.requestAnimationFrame;
    const origCancelRaf = globalThis.cancelAnimationFrame;
    globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      const id = nextId++;
      frames.set(id, cb);
      return id;
    }) as typeof requestAnimationFrame;
    globalThis.cancelAnimationFrame = ((id: number) => {
      frames.delete(id);
    }) as typeof cancelAnimationFrame;

    try {
      const { store, lab } = fakeEngine();
      store.actions.playNow([track]);
      lab.set.mockClear();
      setPositionState.mockClear();

      const listener = mock();
      store.subscribe(listener);

      // Multiple coalesced drag moves push to engine.lab.set immediately,
      // but defer publish and syncPositionState to a single animation frame.
      store.actions.setComp({ thresholdDb: -12 }, { coalesce: true });
      store.actions.setComp({ thresholdDb: -18 }, { coalesce: true });
      store.actions.setComp({ thresholdDb: -24 }, { coalesce: true });

      expect(lab.set).toHaveBeenCalledTimes(3);
      expect(lab.set.mock.calls[2]![0].rack.comp.thresholdDb).toBe(-24);
      expect(listener).not.toHaveBeenCalled();
      expect(setPositionState).not.toHaveBeenCalled();
      expect(frames.size).toBe(1);

      // Firing the animation frame publishes once with the final value.
      const [id1, cb1] = Array.from(frames.entries())[0]!;
      frames.delete(id1);
      cb1(16);
      expect(listener).toHaveBeenCalledTimes(1);
      expect(store.getSnapshot().lab.settings.rack.comp.thresholdDb).toBe(-24);

      // flushLab synchronously flushes pending coalesced updates and cancels the rAF.
      store.actions.setSpeed(1.25, { coalesce: true });
      expect(listener).toHaveBeenCalledTimes(1);
      expect(frames.size).toBe(1);

      store.actions.flushLab();
      expect(frames.size).toBe(0);
      expect(listener).toHaveBeenCalledTimes(2);
      expect(store.getSnapshot().lab.settings.speed).toBe(1.25);

      // Calling flushLab again with nothing pending is a no-op.
      store.actions.flushLab();
      expect(listener).toHaveBeenCalledTimes(2);

      // Discrete action cancels pending rAF and publishes synchronously.
      store.actions.setReverb({ wet: 0.4 }, { coalesce: true });
      expect(frames.size).toBe(1);
      store.actions.setEqOn(true);
      expect(frames.size).toBe(0);
      expect(listener).toHaveBeenCalledTimes(3);
      expect(store.getSnapshot().lab.settings.rack.reverb.wet).toBe(0.4);
      expect(store.getSnapshot().lab.settings.rack.eq.on).toBe(true);

      // destroy cancels any pending coalesced publish frame.
      store.actions.setPitch(2, { coalesce: true });
      expect(frames.size).toBe(1);
      store.destroy();
      expect(frames.size).toBe(0);
    } finally {
      globalThis.requestAnimationFrame = origRaf;
      globalThis.cancelAnimationFrame = origCancelRaf;
    }
  });
});
