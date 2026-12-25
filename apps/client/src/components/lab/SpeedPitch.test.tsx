import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

mock.module("server-only", () => ({}));

const { SpeedPitch } = await import("@/components/lab/SpeedPitch");
const { PlayerStoreContext } =
  await import("@/components/music-player/player-hooks");
import type {
  CompareState,
  LabState,
  PlayerActions,
  PlayerSnapshot,
  PlayerStore,
} from "@/components/music-player/player-store";
import type { MusicPlayerTrack } from "@/components/music-player/types";
import { DEFAULT_LAB } from "@/lib/dsp/lab-settings";

const retryLab = mock();
const retryCompare = mock();

const trackB = {
  ownerType: "track",
  ownerId: 1,
  metadataResolved: true,
  asset: { id: 2, name: "v2.wav", assetPath: "/media/2" },
  trackAudio: { id: 11, version: 2, isPrimary: false, lufs: -12 },
} as MusicPlayerTrack;

function makeStore({
  lab,
  compare = null,
}: {
  lab: Partial<LabState>;
  compare?: CompareState | null;
}): PlayerStore {
  const snapshot: PlayerSnapshot = {
    current: null,
    upcoming: [],
    origin: null,
    isPlaying: false,
    duration: 120,
    loadError: null,
    prefs: { volume: 1, muted: false, repeat: "off", shuffle: false },
    volumeControllable: true,
    compare,
    analyser: null,
    routed: false,
    lab: {
      settings: DEFAULT_LAB,
      phase: "off",
      fraction: 0,
      reason: null,
      retryable: false,
      source: "original",
      pinned: false,
      bypass: false,
      targetLufs: -14,
      ...lab,
    },
    bounce: null,
    compareProgress: 0,
  };
  return {
    subscribe: () => () => {},
    getSnapshot: () => snapshot,
    getServerSnapshot: () => snapshot,
    subscribeProgress: () => () => {},
    getProgress: () => 0,
    subscribeLoudness: () => () => {},
    subscribeSpectrum: () => () => {},
    subscribeGr: () => () => {},
    subscribeNotices: () => () => {},
    actions: {
      setLabMode: mock(),
      setSpeed: mock(),
      setPitch: mock(),
      retryLab,
      retryCompare,
    } as unknown as PlayerActions,
    setPolicy: () => {},
    restoreQueue: () => {},
    keepNow: () => {},
    bindMediaSession: () => () => {},
    destroy: () => {},
  };
}

beforeEach(() => {
  retryLab.mockClear();
  retryCompare.mockClear();
});

afterEach(cleanup);

describe("SpeedPitch", () => {
  it("shows an inline Retry button for retryable unavailable errors and calls retryLab on click", () => {
    render(
      <PlayerStoreContext
        value={makeStore({
          lab: {
            phase: "unavailable",
            reason: "The file could not be downloaded",
            retryable: true,
          },
        })}
      >
        <SpeedPitch />
      </PlayerStoreContext>
    );

    expect(
      screen.getByText("The Lab cannot open this file here")
    ).toBeDefined();
    expect(screen.getByText("The file could not be downloaded")).toBeDefined();

    const retry = screen.getByRole("button", { name: "Retry" });
    fireEvent.click(retry);
    expect(retryLab).toHaveBeenCalledTimes(1);
  });

  it("hides the Retry button for permanent unavailable errors", () => {
    render(
      <PlayerStoreContext
        value={makeStore({
          lab: {
            phase: "unavailable",
            reason: "This format cannot be decoded here",
            retryable: false,
          },
        })}
      >
        <SpeedPitch />
      </PlayerStoreContext>
    );

    expect(
      screen.getByText("This format cannot be decoded here")
    ).toBeDefined();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });

  it("wires ComparePhase Retry to retryCompare when an active comparison fails retryably", () => {
    render(
      <PlayerStoreContext
        value={makeStore({
          lab: {
            phase: "unavailable",
            reason: "The file could not be downloaded",
            retryable: true,
          },
          compare: {
            b: trackB,
            active: "a",
            matched: true,
            unmatched: false,
            phase: "unavailable",
            reason: "The file could not be downloaded",
            retryable: true,
            diff: null,
          },
        })}
      >
        <SpeedPitch />
      </PlayerStoreContext>
    );

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(retryCompare).toHaveBeenCalledTimes(1);
  });
});
