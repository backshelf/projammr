import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

mock.module("server-only", () => ({}));

const { PlayerStoreContext } =
  await import("@/components/music-player/player-hooks");
const { AudioCompareControls } =
  await import("@/components/track-audio/AudioCompareControls");
import type {
  CompareState,
  PlayerActions,
  PlayerSnapshot,
  PlayerStore,
} from "@/components/music-player/player-store";
import type { MusicPlayerTrack } from "@/components/music-player/types";
import { DEFAULT_LAB } from "@/lib/dsp/lab-settings";
import type { TrackAudioWithAsset } from "@workspace/api/api";

const retryCompare = mock();
const onEnd = mock();

const audioA = {
  id: 10,
  version: 1,
  assetId: 1,
  lufs: -12,
  asset: { id: 1, name: "mix-v1.wav", assetPath: "/media/1" },
} as unknown as TrackAudioWithAsset;

const audioB = {
  id: 11,
  version: 2,
  assetId: 2,
  lufs: -14,
  asset: { id: 2, name: "mix-v2.wav", assetPath: "/media/2" },
} as unknown as TrackAudioWithAsset;

const trackB = {
  ownerType: "track",
  ownerId: 1,
  metadataResolved: true,
  asset: { id: 2, name: "mix-v2.wav", assetPath: "/media/2" },
  trackAudio: { id: 11, version: 2, isPrimary: false, lufs: -14 },
} as MusicPlayerTrack;

function makeStore(compare: CompareState): PlayerStore {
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
      retryCompare,
      swapCompare: mock(),
      setCompareMatched: mock(),
      startCompare: mock(),
      playNow: mock(),
      play: mock(),
    } as unknown as PlayerActions,
    setPolicy: () => {},
    restoreQueue: () => {},
    keepNow: () => {},
    bindMediaSession: () => () => {},
    destroy: () => {},
  };
}

beforeEach(() => {
  retryCompare.mockClear();
  onEnd.mockClear();
});

afterEach(cleanup);

describe("AudioCompareControls", () => {
  it("wraps active comparison controls and gives the End comparison button a 44x44px coarse target", () => {
    const comparing: CompareState = {
      phase: "ready",
      b: trackB,
      active: "a",
      matched: true,
      unmatched: false,
      reason: null,
      retryable: false,
      diff: null,
    };

    render(
      <PlayerStoreContext value={makeStore(comparing)}>
        <AudioCompareControls
          audios={[audioA, audioB]}
          selected={audioA}
          toPlayable={() => trackB}
          comparing={comparing}
          onEnd={onEnd}
        />
      </PlayerStoreContext>
    );

    const endButton = screen.getByRole("button", { name: "End comparison" });
    const row = endButton.parentElement as HTMLElement;
    expect(row.className).toContain("flex-wrap");
    expect(row.className).toContain("max-w-full");
    expect(endButton.className).toContain("coarse:min-h-11");
    expect(endButton.className).toContain("coarse:min-w-11");

    fireEvent.click(endButton);
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it("names the version on each side, and says which one is heard", () => {
    const comparing: CompareState = {
      phase: "ready",
      b: trackB,
      active: "b",
      matched: true,
      unmatched: false,
      reason: null,
      retryable: false,
      diff: null,
    };
    render(
      <PlayerStoreContext value={makeStore(comparing)}>
        <AudioCompareControls
          audios={[audioA, audioB]}
          selected={audioA}
          toPlayable={() => trackB}
          comparing={comparing}
          onEnd={onEnd}
        />
      </PlayerStoreContext>
    );
    expect(screen.getByRole("button", { name: "Hear A, v1" }).textContent).toBe(
      "A v1"
    );
    const heard = screen.getByRole("button", { name: "Hear B, v2" });
    expect(heard.textContent).toBe("B v2");
    expect(heard.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("status").textContent).toContain("hearing B v2");
  });

  it("renders an inline Retry pill beside the error line and End comparison button for retryable failures", () => {
    const comparing: CompareState = {
      b: trackB,
      active: "a",
      matched: true,
      unmatched: false,
      phase: "unavailable",
      reason: "The file could not be downloaded",
      retryable: true,
      diff: null,
    };

    render(
      <PlayerStoreContext value={makeStore(comparing)}>
        <AudioCompareControls
          audios={[audioA, audioB]}
          selected={audioA}
          toPlayable={() => trackB}
          comparing={comparing}
          onEnd={onEnd}
        />
      </PlayerStoreContext>
    );

    expect(screen.getByText("The file could not be downloaded")).toBeDefined();
    const retry = screen.getByRole("button", { name: "Retry" });
    const end = screen.getByRole("button", { name: "End comparison" });
    expect(end).toBeDefined();

    fireEvent.click(retry);
    expect(retryCompare).toHaveBeenCalledTimes(1);
    fireEvent.click(end);
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it("hides the Retry pill for non-retryable comparison failures", () => {
    const comparing: CompareState = {
      b: trackB,
      active: "a",
      matched: true,
      unmatched: false,
      phase: "unavailable",
      reason: "This browser cannot run the Lab",
      retryable: false,
      diff: null,
    };

    render(
      <PlayerStoreContext value={makeStore(comparing)}>
        <AudioCompareControls
          audios={[audioA, audioB]}
          selected={audioA}
          toPlayable={() => trackB}
          comparing={comparing}
          onEnd={onEnd}
        />
      </PlayerStoreContext>
    );

    expect(screen.getByText("This browser cannot run the Lab")).toBeDefined();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    expect(
      screen.getByRole("button", { name: "End comparison" })
    ).toBeDefined();
  });
});
