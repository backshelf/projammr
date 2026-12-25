import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import {
  createElement,
  lazy,
  Suspense,
  useSyncExternalStore,
  type ComponentType,
} from "react";
import { DEFAULT_LAB, type LabSettings } from "@/lib/dsp/lab-settings";
import { DEFAULT_PLAYER_INITIAL } from "@/components/music-player/player-initial";
import type {
  PlayerSnapshot,
  PlayerStore,
} from "@/components/music-player/player-store";
import type { MusicPlayerTrack } from "@/components/music-player/types";
import { matchEqGains } from "@workspace/dsp/match-eq";
import {
  SPECTRUM_LAYOUT,
  spectrumBandCentres,
  type Spectrum,
} from "@workspace/dsp/spectrum";

const BAND_CENTRES = spectrumBandCentres(SPECTRUM_LAYOUT);
const makeSpectrum = (slope: number): Spectrum => ({
  hz: BAND_CENTRES,
  db: Array.from({ length: SPECTRUM_LAYOUT.bands }, (_, i) => -24 + i * slope),
});

const REF_SPECTRUM = makeSpectrum(0.15);
const V2_SPECTRUM = makeSpectrum(-0.05);
const V3_SPECTRUM = makeSpectrum(0.02);

const V2_TRACK: MusicPlayerTrack = {
  ownerType: "track",
  ownerId: 10,
  asset: { id: 20, name: "v2.wav", assetPath: "./v2.wav" },
  trackAudio: { id: 2, version: 2, isPrimary: false },
};

const V3_TRACK: MusicPlayerTrack = {
  ownerType: "track",
  ownerId: 10,
  asset: { id: 30, name: "v3.wav", assetPath: "./v3.wav" },
  trackAudio: { id: 3, version: 3, isPrimary: true },
};

const spectraByAudioId = new Map<number, Spectrum | null>();
const measureListeners = new Set<() => void>();
const setEqCurve = mock<(gains: number[] | null) => void>();

function publishMeasure(audioId: number, spectrum: Spectrum) {
  spectraByAudioId.set(audioId, spectrum);
  for (const listener of measureListeners) listener();
}

let currentTrack: MusicPlayerTrack | null = V2_TRACK;
let labSettings: LabSettings = {
  ...DEFAULT_LAB,
  auditions: {
    ...DEFAULT_LAB.auditions,
    matchEq: { audioId: 1, ownerType: "track", ownerId: 10 },
  },
};
const listeners = new Set<() => void>();

function buildSnapshot(): PlayerSnapshot {
  return {
    current: currentTrack,
    upcoming: [],
    origin: null,
    isPlaying: false,
    duration: 120,
    loadError: null,
    lab: {
      settings: labSettings,
      pinned: false,
      bypass: false,
      phase: "idle",
      targetLufs: -14,
    },
    compare: null,
    bounce: null,
  } as unknown as PlayerSnapshot;
}

let snapshot = buildSnapshot();

function notify() {
  snapshot = buildSnapshot();
  for (const listener of listeners) listener();
}

function makeFakeStore(): PlayerStore {
  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: () => snapshot,
    getServerSnapshot: () => snapshot,
    subscribeProgress: () => () => {},
    getProgress: () => 0,
    subscribeLoudness: () => () => {},
    subscribeSpectrum: () => () => {},
    subscribeGr: () => () => {},
    subscribeNotices: () => () => {},
    actions: {
      pause: mock(),
      setEqCurve,
    } as unknown as PlayerStore["actions"],
    setPolicy: mock(),
    restoreQueue: mock(),
    keepNow: () => {},
    bindMediaSession: () => mock(),
    destroy: mock(),
  };
}

mock.module("@/components/music-player/player-store", () => ({
  createPlayerStore: () => makeFakeStore(),
}));

mock.module("@/components/music-player/NowPlayingHost", () => ({
  NowPlayingHost: () => null,
}));

mock.module("@/components/track-audio/measures", () => ({
  useTrackAudioMeasure: (audioId: number | null) =>
    useSyncExternalStore(
      (listener) => {
        measureListeners.add(listener);
        return () => measureListeners.delete(listener);
      },
      () => (audioId === null ? null : (spectraByAudioId.get(audioId) ?? null)),
      () => null
    ),
}));

mock.module("@/lib/policies/provider", () => ({
  usePlaybackPolicy: () => ({
    persistQueue: false,
    crossfadeSeconds: 0,
    seekSmallSeconds: 5,
    seekLargeSeconds: 15,
  }),
  useLabPolicy: () => ({
    normaliseTargetLufs: -14,
    keepEngaged: false,
    releaseDelayMs: 3000,
    rememberAuditions: true,
  }),
  useFeedbackPolicy: () => ({ undoWindowMs: 10_000 }),
}));

const dynamicLoadSpy = mock();

mock.module("next/dynamic", () => ({
  __esModule: true,
  default: (
    loader: () => Promise<
      | { default: ComponentType<Record<string, unknown>> }
      | ComponentType<Record<string, unknown>>
    >
  ) => {
    const Lazy = lazy(async () => {
      dynamicLoadSpy();
      const mod = await loader();
      return typeof mod === "function" ? { default: mod } : mod;
    });
    return function DynamicTestWrapper(props: Record<string, unknown>) {
      return createElement(
        Suspense,
        { fallback: null },
        createElement(Lazy, props)
      );
    };
  },
}));

const { MusicPlayerProvider } =
  await import("@/components/music-player/MusicPlayerProvider");

describe("MatchEqSync via MusicPlayerProvider", () => {
  beforeEach(() => {
    dynamicLoadSpy.mockClear();
    setEqCurve.mockClear();
    spectraByAudioId.clear();
    spectraByAudioId.set(1, REF_SPECTRUM);
    spectraByAudioId.set(2, V2_SPECTRUM);
    currentTrack = V2_TRACK;
    labSettings = {
      ...DEFAULT_LAB,
      auditions: {
        ...DEFAULT_LAB.auditions,
        matchEq: { audioId: 1, ownerType: "track", ownerId: 10 },
      },
    };
    snapshot = buildSnapshot();
  });

  afterEach(() => {
    cleanup();
    listeners.clear();
    measureListeners.clear();
  });

  it("does not load MatchEqSync while auditions.matchEq is null", () => {
    labSettings = {
      ...DEFAULT_LAB,
      auditions: {
        ...DEFAULT_LAB.auditions,
        matchEq: null,
      },
    };
    snapshot = buildSnapshot();

    render(
      <MusicPlayerProvider initial={DEFAULT_PLAYER_INITIAL}>
        <div>app</div>
      </MusicPlayerProvider>
    );

    expect(dynamicLoadSpy).not.toHaveBeenCalled();
    expect(setEqCurve).not.toHaveBeenCalled();
  });

  it("computes and applies a remembered match-EQ curve on reload without mounting the MatchEq UI", async () => {
    render(
      <MusicPlayerProvider initial={DEFAULT_PLAYER_INITIAL}>
        <div>app</div>
      </MusicPlayerProvider>
    );

    await waitFor(() => {
      expect(setEqCurve).toHaveBeenLastCalledWith(
        matchEqGains(REF_SPECTRUM, V2_SPECTRUM)
      );
    });
  });

  it("clears the stale curve while the new version's spectrum is missing and recomputes once it lands", async () => {
    render(
      <MusicPlayerProvider initial={DEFAULT_PLAYER_INITIAL}>
        <div>app</div>
      </MusicPlayerProvider>
    );
    await waitFor(() => {
      expect(setEqCurve).toHaveBeenLastCalledWith(
        matchEqGains(REF_SPECTRUM, V2_SPECTRUM)
      );
    });
    setEqCurve.mockClear();

    // Switch from v2 to v3 before v3's spectrum has arrived.
    act(() => {
      currentTrack = V3_TRACK;
      notify();
    });
    expect(setEqCurve).toHaveBeenLastCalledWith(null);

    // Once v3's spectrum lands, MatchEqSync computes and applies v3's curve.
    setEqCurve.mockClear();
    act(() => {
      publishMeasure(3, V3_SPECTRUM);
    });
    expect(setEqCurve).toHaveBeenLastCalledWith(
      matchEqGains(REF_SPECTRUM, V3_SPECTRUM)
    );
  });

  it("clears the active curve when auditions.matchEq returns to null", async () => {
    render(
      <MusicPlayerProvider initial={DEFAULT_PLAYER_INITIAL}>
        <div>app</div>
      </MusicPlayerProvider>
    );

    await waitFor(() => {
      expect(setEqCurve).toHaveBeenLastCalledWith(
        matchEqGains(REF_SPECTRUM, V2_SPECTRUM)
      );
    });
    setEqCurve.mockClear();

    act(() => {
      labSettings = {
        ...DEFAULT_LAB,
        auditions: {
          ...DEFAULT_LAB.auditions,
          matchEq: null,
        },
      };
      notify();
    });

    expect(setEqCurve).toHaveBeenLastCalledWith(null);
  });
});
