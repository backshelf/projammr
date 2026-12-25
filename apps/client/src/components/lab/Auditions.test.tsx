import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { expectLabelInName } from "@workspace/test/label-in-name";
import { Auditions } from "@/components/lab/Auditions";
import { PlayerStoreContext } from "@/components/music-player/player-hooks";
import type {
  PlayerActions,
  PlayerSnapshot,
  PlayerStore,
} from "@/components/music-player/player-store";
import { DEFAULT_LAB, type LabSettings } from "@/lib/dsp/lab-settings";
import { TooltipProvider } from "@workspace/ui/components/tooltip";

const setAudition = mock();

function makeStore(
  auditions: Partial<LabSettings["auditions"]> = {}
): PlayerStore {
  const snapshot: PlayerSnapshot = {
    current: null,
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
        auditions: { ...DEFAULT_LAB.auditions, ...auditions },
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
    actions: { setAudition } as unknown as PlayerActions,
    setPolicy: () => {},
    restoreQueue: () => {},
    keepNow: () => {},
    bindMediaSession: () => () => {},
    destroy: () => {},
  };
}

beforeEach(() => {
  setAudition.mockClear();
});

afterEach(cleanup);

describe("Auditions", () => {
  it("preserves visible Ø R text in the right-channel polarity TogglePill accessible name", () => {
    const { rerender } = render(
      <TooltipProvider>
        <PlayerStoreContext value={makeStore({ polarityRight: false })}>
          <Auditions lufs={-14} />
        </PlayerStoreContext>
      </TooltipProvider>
    );

    const pill = screen.getByRole("button", {
      name: "Ø R — flip the right channel's polarity",
    });
    expectLabelInName(pill);
    expect(pill.getAttribute("aria-pressed")).toBe("false");

    fireEvent.click(pill);
    expect(setAudition).toHaveBeenCalledWith({ polarityRight: true });

    rerender(
      <TooltipProvider>
        <PlayerStoreContext value={makeStore({ polarityRight: true })}>
          <Auditions lufs={-14} />
        </PlayerStoreContext>
      </TooltipProvider>
    );
    expectLabelInName(pill);
    expect(pill.getAttribute("aria-pressed")).toBe("true");
  });
});
