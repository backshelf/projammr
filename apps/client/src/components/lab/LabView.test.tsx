import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";

const sectionRenders = {
  speedPitch: 0,
  rackEq: 0,
  rackComp: 0,
  rackReverb: 0,
  auditions: 0,
  matchEq: 0,
  bounce: 0,
};

mock.module("server-only", () => ({}));
mock.module("@/components/lab/SpeedPitch", () => ({
  SpeedPitch: () => {
    sectionRenders.speedPitch++;
    return <div data-testid="speed-pitch" />;
  },
}));
mock.module("@/components/lab/RackEq", () => ({
  RackEq: () => {
    sectionRenders.rackEq++;
    return <div data-testid="rack-eq" />;
  },
}));
mock.module("@/components/lab/RackComp", () => ({
  RackComp: () => {
    sectionRenders.rackComp++;
    return <div data-testid="rack-comp" />;
  },
}));
mock.module("@/components/lab/RackReverb", () => ({
  RackReverb: () => {
    sectionRenders.rackReverb++;
    return <div data-testid="rack-reverb" />;
  },
}));
mock.module("@/components/lab/Auditions", () => ({
  Auditions: () => {
    sectionRenders.auditions++;
    return <div data-testid="auditions" />;
  },
}));
mock.module("@/components/lab/MatchEq", () => ({
  MatchEq: () => {
    sectionRenders.matchEq++;
    return <div data-testid="match-eq" />;
  },
}));
mock.module("@/components/lab/Bounce", () => ({
  Bounce: () => {
    sectionRenders.bounce++;
    return <div data-testid="bounce" />;
  },
}));

const { LabView } = await import("@/components/lab/LabView");
const { PlayerStoreContext } =
  await import("@/components/music-player/player-hooks");

import type {
  PlayerActions,
  PlayerSnapshot,
  PlayerStore,
} from "@/components/music-player/player-store";
import type { MusicPlayerTrack } from "@/components/music-player/types";
import { DEFAULT_LAB, type LabSettings } from "@/lib/dsp/lab-settings";

const setLabBypass = mock();
const resetLab = mock();

function makeStore(
  settings: LabSettings = DEFAULT_LAB,
  bypass = false
): PlayerStore {
  const snapshot: PlayerSnapshot = {
    current: track,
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
      settings,
      phase: "off",
      fraction: 0,
      reason: null,
      source: "original",
      pinned: false,
      bypass,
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
      setLabBypass,
      resetLab,
    } as unknown as PlayerActions,
    setPolicy: () => {},
    restoreQueue: () => {},
    bindMediaSession: () => () => {},
    destroy: () => {},
  };
}

const track = {
  ownerType: "track",
  ownerId: 1,
  metadataResolved: true,
  asset: { id: 1, name: "demo.wav", assetPath: "/media/1" },
  trackAudio: { id: 10, version: 1, isPrimary: true, lufs: -12 },
} as MusicPlayerTrack;

beforeEach(() => {
  setLabBypass.mockClear();
  resetLab.mockClear();
});

afterEach(cleanup);

describe("LabView", () => {
  it("toggles bypass on click and on pressing b outside inputs", () => {
    render(
      <PlayerStoreContext value={makeStore()}>
        <LabView current={track} audios={null} />
      </PlayerStoreContext>
    );

    const bypass = screen.getByRole("button", { name: /Bypass/i });
    fireEvent.click(bypass);
    expect(setLabBypass).toHaveBeenCalledWith(true);

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "b" }));
    expect(setLabBypass).toHaveBeenCalledTimes(2);
    expect(setLabBypass).toHaveBeenLastCalledWith(true);
  });

  it("ignores b keydown when typing in an input", () => {
    render(
      <PlayerStoreContext value={makeStore()}>
        <div>
          <input aria-label="freq" />
          <LabView current={track} audios={null} />
        </div>
      </PlayerStoreContext>
    );

    const input = screen.getByLabelText("freq");
    fireEvent.keyDown(input, { key: "b" });
    expect(setLabBypass).not.toHaveBeenCalled();
  });

  it("disables Reset all at defaults and calls resetLab when dirty or bypassed", () => {
    const { rerender } = render(
      <PlayerStoreContext value={makeStore()}>
        <LabView current={track} audios={null} />
      </PlayerStoreContext>
    );
    const reset = screen.getByRole("button", { name: "Reset all" });
    expect(reset.hasAttribute("disabled")).toBe(true);

    rerender(
      <PlayerStoreContext
        value={makeStore({ ...DEFAULT_LAB, speed: 1.25 }, false)}
      >
        <LabView current={track} audios={null} />
      </PlayerStoreContext>
    );
    expect(reset.hasAttribute("disabled")).toBe(false);

    fireEvent.click(reset);
    expect(resetLab).toHaveBeenCalledTimes(1);
  });

  it("updates Bypass and Reset all without re-rendering LabView sections on Lab state changes", () => {
    const listeners = new Set<() => void>();
    let snapshot: PlayerSnapshot = {
      current: track,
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

    const store: PlayerStore = {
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
      actions: {
        setLabBypass,
        resetLab,
      } as unknown as PlayerActions,
      setPolicy: () => {},
      restoreQueue: () => {},
      bindMediaSession: () => () => {},
      destroy: () => {},
    };

    const emit = (next: Partial<PlayerSnapshot["lab"]>) => {
      act(() => {
        snapshot = {
          ...snapshot,
          lab: { ...snapshot.lab, ...next },
        };
        for (const listener of listeners) listener();
      });
    };

    render(
      <PlayerStoreContext value={store}>
        <LabView current={track} audios={null} />
      </PlayerStoreContext>
    );

    const reset = screen.getByRole("button", { name: "Reset all" });
    const bypass = screen.getByRole("button", { name: /Bypass/i });
    expect(reset.hasAttribute("disabled")).toBe(true);
    expect(bypass.getAttribute("aria-pressed")).toBe("false");

    const before = { ...sectionRenders };

    // Mutate settings and bypass through the external store: header reflects live state
    // while LabView and its seven sections do not re-render.
    emit({ settings: { ...DEFAULT_LAB, speed: 1.25 } });
    expect(reset.hasAttribute("disabled")).toBe(false);

    emit({ bypass: true });
    expect(bypass.getAttribute("aria-pressed")).toBe("true");

    emit({ settings: DEFAULT_LAB, bypass: false });
    expect(reset.hasAttribute("disabled")).toBe(true);
    expect(bypass.getAttribute("aria-pressed")).toBe("false");
    expect(sectionRenders).toEqual(before);
  });
});
