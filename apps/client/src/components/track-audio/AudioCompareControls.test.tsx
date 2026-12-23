import { afterEach, describe, expect, it, mock } from "bun:test";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

mock.module("server-only", () => ({}));

const { AudioCompareControls } =
  await import("@/components/track-audio/AudioCompareControls");
const { PlayerStoreContext } =
  await import("@/components/music-player/player-hooks");

import type {
  CompareState,
  PlayerActions,
  PlayerSnapshot,
  PlayerStore,
} from "@/components/music-player/player-store";
import type { MusicPlayerTrack } from "@/components/music-player/types";
import { DEFAULT_LAB } from "@/lib/dsp/lab-settings";
import type { TrackAudioWithAsset } from "@workspace/api/api";

afterEach(cleanup);

function makeAudio(id: number, version: number): TrackAudioWithAsset {
  return {
    id,
    trackId: 1,
    assetId: id * 10,
    version,
    isPrimary: version === 2,
    primaryPinned: false,
    lufs: -14,
    truePeakDb: -1,
    durationMs: 120000,
    duplicateOfId: null,
    analysisOutstanding: false,
    bouncedFrom: null,
    createdAt: "2026-01-01T00:00:00Z",
    asset: {
      id: id * 10,
      name: `mix-v${version}.wav`,
      assetPath: `/media/${id * 10}`,
    },
  } as unknown as TrackAudioWithAsset;
}

function toPlayable(audio: TrackAudioWithAsset): MusicPlayerTrack {
  return {
    ownerType: "track",
    ownerId: 1,
    metadataResolved: true,
    asset: audio.asset,
    trackAudio: {
      id: audio.id,
      version: audio.version,
      isPrimary: audio.isPrimary,
      lufs: audio.lufs,
    },
  } as MusicPlayerTrack;
}

function makeStore(): PlayerStore {
  const snapshot: PlayerSnapshot = {
    current: null,
    upcoming: [],
    isPlaying: false,
    duration: 120,
    loadError: null,
    prefs: { volume: 1, muted: false, repeat: "off", shuffle: false },
    volumeControllable: true,
    compare: null,
    analyser: null,
    routed: false,
    lab: {
      settings: DEFAULT_LAB,
      phase: "off",
      fraction: 0,
      reason: null,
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
    actions: {
      playNow: mock(),
      startCompare: mock(),
      play: mock(),
      swapCompare: mock(),
      setCompareMatched: mock(),
    } as unknown as PlayerActions,
    setPolicy: () => {},
    restoreQueue: () => {},
    bindMediaSession: () => () => {},
    destroy: () => {},
  };
}

describe("AudioCompareControls", () => {
  it("wraps active comparison controls and gives the End comparison button a 44x44px coarse target", () => {
    const a = makeAudio(1, 2);
    const b = makeAudio(2, 1);
    const onEnd = mock();
    const comparing: CompareState = {
      phase: "ready",
      b: toPlayable(b),
      active: "a",
      matched: true,
      unmatched: false,
      reason: null,
      diff: null,
    };

    render(
      <PlayerStoreContext value={makeStore()}>
        <AudioCompareControls
          audios={[a, b]}
          selected={a}
          toPlayable={toPlayable}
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
});
