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

const { LAB_COMMANDS } = await import("@/components/commands/lab");
const { CommandRegistry } = await import("@/components/commands/provider");
const { LabView } = await import("@/components/lab/LabView");
const { PlayerStoreContext } =
  await import("@/components/music-player/player-hooks");

import type { ActionContext } from "@/components/commands/types";
import type {
  CompareState,
  PlayerActions,
  PlayerSnapshot,
  PlayerStore,
} from "@/components/music-player/player-store";
import type { MusicPlayerTrack } from "@/components/music-player/types";
import { DEFAULT_LAB, type LabSettings } from "@/lib/dsp/lab-settings";
import type { KeymapOverrides } from "@workspace/ui/lib/keymap";

const setLabBypass = mock();
const resetLab = mock();
const endCompare = mock();

function makeStore(
  settings: LabSettings = DEFAULT_LAB,
  bypass = false,
  compare: CompareState | null = null
): PlayerStore {
  const snapshot: PlayerSnapshot = {
    current: track,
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
      settings,
      phase: "off",
      fraction: 0,
      reason: null,
      retryable: false,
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
    subscribeNotices: () => () => {},
    actions: {
      setLabBypass,
      resetLab,
      endCompare,
    } as unknown as PlayerActions,
    setPolicy: () => {},
    restoreQueue: () => {},
    keepNow: () => {},
    bindMediaSession: () => () => {},
    destroy: () => {},
  };
}

function renderLabView({
  store = makeStore(),
  current = track as MusicPlayerTrack | null,
  overrides,
  withRegistry = true,
  extra,
}: {
  store?: PlayerStore;
  current?: MusicPlayerTrack | null;
  overrides?: KeymapOverrides;
  withRegistry?: boolean;
  extra?: React.ReactNode;
} = {}) {
  const context = {
    player: store,
    playerActions: store.actions,
  } as unknown as ActionContext;

  const content = (
    <PlayerStoreContext value={store}>
      {extra}
      <LabView current={current} audios={null} />
    </PlayerStoreContext>
  );

  return render(
    withRegistry ? (
      <CommandRegistry
        commands={LAB_COMMANDS}
        context={context}
        overrides={overrides}
      >
        {content}
      </CommandRegistry>
    ) : (
      content
    )
  );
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
  endCompare.mockClear();
});

afterEach(cleanup);

describe("LabView", () => {
  it("toggles bypass on click and on pressing b through CommandRegistry", () => {
    renderLabView();

    const bypass = screen.getByRole("button", { name: /Bypass/i });
    expect(bypass.getAttribute("aria-keyshortcuts")).toBe("b");
    const kbd = bypass.querySelector("kbd");
    expect(kbd?.textContent).toBe("b");
    expect(kbd?.className).not.toContain("opacity-");

    fireEvent.click(bypass);
    expect(setLabBypass).toHaveBeenCalledWith(true);

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "b" }));
    expect(setLabBypass).toHaveBeenCalledTimes(2);
    expect(setLabBypass).toHaveBeenLastCalledWith(true);
  });

  it("ignores b keydown when typing in an input", () => {
    renderLabView({ extra: <input aria-label="freq" /> });

    const input = screen.getByLabelText("freq");
    fireEvent.keyDown(input, { key: "b" });
    expect(setLabBypass).not.toHaveBeenCalled();
  });

  it("stops b and removes the key hint and aria-keyshortcuts when unbound", () => {
    renderLabView({ overrides: { "toggle-lab-bypass": [] } });

    const bypass = screen.getByRole("button", { name: "Bypass" });
    expect(bypass.getAttribute("aria-keyshortcuts")).toBeNull();
    expect(bypass.querySelector("kbd")).toBeNull();

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "b" }));
    expect(setLabBypass).not.toHaveBeenCalled();
  });

  it("activates on Alt+B, leaves bare b inert, and updates the hint and aria-keyshortcuts when remapped", () => {
    renderLabView({ overrides: { "toggle-lab-bypass": ["alt+b"] } });

    const bypass = screen.getByRole("button", { name: /Bypass/i });
    expect(bypass.getAttribute("aria-keyshortcuts")).toBe("Alt+B");
    expect(bypass.querySelector("kbd")?.textContent).toBe("Alt+B");

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "b" }));
    expect(setLabBypass).not.toHaveBeenCalled();

    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "b", altKey: true })
    );
    expect(setLabBypass).toHaveBeenCalledTimes(1);
    expect(setLabBypass).toHaveBeenLastCalledWith(true);
  });

  it("does not push the Lab bypass scope when no track is loaded or comparison is unmatched", () => {
    const emptyView = renderLabView({ current: null });
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "b" }));
    expect(setLabBypass).not.toHaveBeenCalled();
    emptyView.unmount();

    renderLabView({
      store: makeStore(DEFAULT_LAB, false, {
        phase: "ready",
        unmatched: true,
      } as CompareState),
    });
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "b" }));
    expect(setLabBypass).not.toHaveBeenCalled();
  });

  it("renders without a key hint or window listener outside CommandRegistry", () => {
    renderLabView({ withRegistry: false });

    const bypass = screen.getByRole("button", { name: "Bypass" });
    expect(bypass.getAttribute("aria-keyshortcuts")).toBeNull();
    expect(bypass.querySelector("kbd")).toBeNull();

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "b" }));
    expect(setLabBypass).not.toHaveBeenCalled();
  });

  it("disables Reset all at defaults and calls resetLab when dirty or bypassed", () => {
    const store = makeStore();
    const context = {
      player: store,
      playerActions: store.actions,
    } as unknown as ActionContext;
    const { rerender } = render(
      <CommandRegistry commands={LAB_COMMANDS} context={context}>
        <PlayerStoreContext value={store}>
          <LabView current={track} audios={null} />
        </PlayerStoreContext>
      </CommandRegistry>
    );
    const reset = screen.getByRole("button", { name: "Reset all" });
    expect(reset.hasAttribute("disabled")).toBe(true);

    const dirtyStore = makeStore({ ...DEFAULT_LAB, speed: 1.25 }, false);
    rerender(
      <CommandRegistry
        commands={LAB_COMMANDS}
        context={
          {
            player: dirtyStore,
            playerActions: dirtyStore.actions,
          } as unknown as ActionContext
        }
      >
        <PlayerStoreContext value={dirtyStore}>
          <LabView current={track} audios={null} />
        </PlayerStoreContext>
      </CommandRegistry>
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
      subscribeNotices: () => () => {},
      actions: {
        setLabBypass,
        resetLab,
      } as unknown as PlayerActions,
      setPolicy: () => {},
      restoreQueue: () => {},
      keepNow: () => {},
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

    const { container } = render(
      <PlayerStoreContext value={store}>
        <LabView current={track} audios={null} />
      </PlayerStoreContext>
    );

    const reset = screen.getByRole("button", { name: "Reset all" });
    const bypass = screen.getByRole("button", { name: /Bypass/i });
    const frame = container.querySelector(
      '[data-slot="lab-bypass-frame"]'
    ) as HTMLElement;
    expect(reset.hasAttribute("disabled")).toBe(true);
    expect(bypass.getAttribute("aria-pressed")).toBe("false");
    expect(frame.hasAttribute("data-bypassed")).toBe(false);
    expect(
      container.querySelector('[data-slot="lab-bypass-banner"]')
    ).toBeNull();

    const before = { ...sectionRenders };

    // Mutate settings and bypass through the external store: header reflects live state
    // while LabView and its seven sections do not re-render.
    emit({ settings: { ...DEFAULT_LAB, speed: 1.25 } });
    expect(reset.hasAttribute("disabled")).toBe(false);

    emit({ bypass: true });
    expect(bypass.getAttribute("aria-pressed")).toBe("true");
    expect(frame.hasAttribute("data-bypassed")).toBe(true);
    expect(frame.className).not.toContain("opacity-");
    expect(
      container.querySelector('[data-slot="lab-bypass-banner"]')
    ).not.toBeNull();

    emit({ settings: DEFAULT_LAB, bypass: false });
    expect(reset.hasAttribute("disabled")).toBe(true);
    expect(bypass.getAttribute("aria-pressed")).toBe("false");
    expect(frame.hasAttribute("data-bypassed")).toBe(false);
    expect(
      container.querySelector('[data-slot="lab-bypass-banner"]')
    ).toBeNull();
    expect(sectionRenders).toEqual(before);
  });

  it("keeps Bounce outside the bypassed frame that marks the rack sections", () => {
    renderLabView({ store: makeStore(DEFAULT_LAB, true) });

    const speedPitch = screen.getByTestId("speed-pitch");
    const rackEq = screen.getByTestId("rack-eq");
    const auditions = screen.getByTestId("auditions");
    const bounce = screen.getByTestId("bounce");

    expect(speedPitch.closest("[data-bypassed]")).not.toBeNull();
    expect(rackEq.closest("[data-bypassed]")).not.toBeNull();
    expect(auditions.closest("[data-bypassed]")).not.toBeNull();
    expect(bounce.closest("[data-bypassed]")).toBeNull();
  });

  it("shows active compared side and an End comparison button during unmatched compare", () => {
    const trackB = {
      ...track,
      asset: { id: 2, name: "demo-v2.wav", assetPath: "/media/2" },
      trackAudio: { id: 11, version: 2, isPrimary: false, lufs: -11 },
    } as MusicPlayerTrack;

    renderLabView({
      store: makeStore(DEFAULT_LAB, false, {
        b: trackB,
        active: "b",
        matched: false,
        unmatched: true,
        phase: "ready",
        reason: null,
        retryable: false,
        diff: null,
      }),
    });

    expect(
      screen.getByText(/The Lab is paused while comparing on this device/i)
    ).toBeDefined();
    expect(screen.getByText(/B \(v2\)/i)).toBeDefined();

    const endButton = screen.getByRole("button", { name: "End comparison" });
    expect(endButton.className).toContain("coarse:min-h-11");

    fireEvent.click(endButton);
    expect(endCompare).toHaveBeenCalledTimes(1);
  });
});
