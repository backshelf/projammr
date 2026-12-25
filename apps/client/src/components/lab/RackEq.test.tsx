import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { expectLabelInName } from "@workspace/test/label-in-name";

mock.module("@/components/spectrum/LiveSpectrumScale", () => ({
  LiveSpectrumScale: () => <div data-testid="live-spectrum" />,
}));
mock.module("@/components/track-audio/measures", () => ({
  useTrackAudioMeasure: () => null,
}));

const { RackEq } = await import("@/components/lab/RackEq");
const { PlayerStoreContext } =
  await import("@/components/music-player/player-hooks");

import { stepQ } from "@/components/lab/eq-curve-geometry";
import type {
  PlayerActions,
  PlayerSnapshot,
  PlayerStore,
} from "@/components/music-player/player-store";
import type { MusicPlayerTrack } from "@/components/music-player/types";
import { DEFAULT_LAB, type EqBand } from "@/lib/dsp/lab-settings";

const setEqOn = mock();
const setEqBand = mock();

function makeStore(bands: EqBand[]): PlayerStore {
  const snapshot: PlayerSnapshot = {
    current: {
      ownerType: "track",
      ownerId: 1,
      metadataResolved: true,
      asset: { id: 1, name: "demo.wav", assetPath: "/media/1" },
      trackAudio: { id: 10, version: 1, isPrimary: true, lufs: -12 },
    } as MusicPlayerTrack,
    upcoming: [],
    origin: null,
    isPlaying: false,
    duration: 120,
    loadError: null,
    prefs: { volume: 1, muted: false, repeat: "off", shuffle: false },
    volumeControllable: true,
    compare: null,
    analyser: null,
    routed: false,
    lab: {
      settings: {
        ...DEFAULT_LAB,
        rack: {
          ...DEFAULT_LAB.rack,
          eq: { on: true, bands },
        },
      },
      phase: "live",
      fraction: 1,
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
      setEqOn,
      setEqBand,
    } as unknown as PlayerActions,
    setPolicy: () => {},
    restoreQueue: () => {},
    keepNow: () => {},
    bindMediaSession: () => () => {},
    destroy: () => {},
  };
}

beforeEach(() => {
  setEqOn.mockClear();
  setEqBand.mockClear();
});

afterEach(cleanup);

describe("RackEq", () => {
  it("exposes coarse-pointer Q steppers, Reset, and Off actions when a handle is tapped", () => {
    const bands = DEFAULT_LAB.rack.eq.bands.map((b) => ({ ...b }));
    bands[1] = { ...bands[1]!, hz: 1200, gainDb: 3.5, q: 1.4 };

    render(
      <PlayerStoreContext value={makeStore(bands)}>
        <RackEq />
      </PlayerStoreContext>
    );

    expect(screen.queryByLabelText("Band 2 quick actions")).toBeNull();

    const handle = screen.getByRole("slider", { name: "EQ band 2" });
    handle.setPointerCapture = () => {};
    fireEvent.pointerDown(handle, { pointerId: 1, pointerType: "touch" });
    fireEvent.pointerUp(handle, { pointerId: 1, pointerType: "touch" });

    expect(handle.hasAttribute("data-selected")).toBe(true);
    const strip = screen.getByLabelText("Band 2 quick actions");
    expect(strip.className).toContain("hidden");
    expect(strip.className).toContain("coarse:flex");

    const qDown = screen.getByRole("button", {
      name: "Q − — decrease band 2 Q",
    });
    const qUp = screen.getByRole("button", {
      name: "Q + — increase band 2 Q",
    });
    const reset = screen.getByRole("button", { name: "Reset band 2" });
    const disable = screen.getByRole("button", {
      name: "Off — disable band 2",
    });

    for (const button of [qDown, qUp, reset, disable]) {
      expectLabelInName(button);
      expect(button.className).toContain("coarse:min-h-11");
      expect(button.className).toContain("coarse:min-w-11");
    }

    fireEvent.click(qDown);
    expect(setEqBand).toHaveBeenCalledWith(1, { q: stepQ(1.4, -1, false) });

    fireEvent.click(qUp);
    expect(setEqBand).toHaveBeenCalledWith(1, { q: stepQ(1.4, 1, false) });

    fireEvent.click(reset);
    expect(setEqBand).toHaveBeenCalledWith(1, {
      gainDb: 0,
      q: DEFAULT_LAB.rack.eq.bands[1]!.q,
    });

    fireEvent.click(disable);
    expect(setEqBand).toHaveBeenCalledWith(1, { kind: "off" });
    expect(screen.queryByLabelText("Band 2 quick actions")).toBeNull();
  });
});
