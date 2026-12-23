import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { PlayerStoreContext } from "@/components/music-player/player-hooks";
import type {
  PlayerActions,
  PlayerSnapshot,
  PlayerStore,
} from "@/components/music-player/player-store";
import { DEFAULT_POLICIES } from "@/lib/policies/policies";
import { PoliciesProvider } from "@/lib/policies/provider";
import { Profiler, type ReactNode } from "react";
import { SpectrogramStrip } from "./SpectrogramStrip";

function createMockStore(): PlayerStore {
  const snapshot = (): PlayerSnapshot =>
    ({
      current: null,
      upcoming: [],
      isPlaying: false,
      duration: 0,
      loadError: null,
      prefs: { volume: 1, muted: false, shuffle: false, repeat: "off" },
      volumeControllable: true,
      compare: null,
      compareProgress: 0,
      analyser: null,
      routed: false,
      lab: { phase: "idle", settings: {}, targetLufs: -14 },
      bounce: null,
    }) as unknown as PlayerSnapshot;

  return {
    subscribe: () => () => {},
    getSnapshot: snapshot,
    getServerSnapshot: snapshot,
    getProgress: () => 0,
    subscribeProgress: () => () => {},
    actions: {} as PlayerActions,
  } as unknown as PlayerStore;
}

function Wrapper({ children }: { children: ReactNode }) {
  return (
    <PoliciesProvider policies={DEFAULT_POLICIES}>
      <PlayerStoreContext value={createMockStore()}>
        {children}
      </PlayerStoreContext>
    </PoliciesProvider>
  );
}

afterEach(cleanup);

describe("SpectrogramStrip", () => {
  it("supports expand toggle, renders log Hz ticks, and shows studio hover readout with transform crosshair and zero re-renders", async () => {
    const onRender = mock();
    const { container } = render(
      <Profiler id="spectrogram" onRender={onRender}>
        <SpectrogramStrip
          spectrogramKey="analysis/spec.png"
          durationSeconds={120}
          getSeconds={() => 0}
          onSeek={mock()}
        />
      </Profiler>,
      { wrapper: Wrapper }
    );

    const slider = screen.getByRole("slider", {
      name: "Seek to a position in spectrogram",
    });

    for (const tick of ["50", "200", "1k", "4k", "16k"]) {
      expect(screen.getByText(tick)).toBeTruthy();
    }

    fireEvent.click(screen.getByRole("button", { name: "Expand" }));
    expect(screen.getByRole("button", { name: "Collapse" })).toBeTruthy();

    const rendersBeforeHover = onRender.mock.calls.length;

    Object.defineProperty(slider, "getBoundingClientRect", {
      value: () => ({ left: 0, width: 200, top: 0, height: 176 }),
    });
    fireEvent.pointerEnter(slider, { pointerType: "mouse" });
    fireEvent.pointerMove(slider, {
      pointerType: "mouse",
      clientX: 100,
      clientY: 88,
    });
    await waitFor(() => {
      expect(
        screen.getByText(/1:00\.0 · .* Hz \(.*\) · −80\.0 dB/)
      ).toBeTruthy();
    });

    const ghost = container.querySelector<HTMLElement>(
      '[data-slot="timeline-hover-ghost"]'
    );
    const crosshair = container.querySelector<HTMLElement>(
      '[data-slot="spectrogram-crosshair"]'
    );
    expect(ghost?.style.transform).toBe("translateX(50.0000%)");
    expect(ghost?.style.left).toBe("");
    expect(crosshair?.style.transform).toBe("translateY(50.0000%)");
    expect(crosshair?.style.top).toBe("");
    expect(crosshair?.style.opacity).toBe("1");
    expect(onRender).toHaveBeenCalledTimes(rendersBeforeHover);

    fireEvent.pointerLeave(slider, { pointerType: "mouse" });
    expect(crosshair?.style.opacity).toBe("0");
    expect(ghost?.style.opacity).toBe("0");
    expect(onRender).toHaveBeenCalledTimes(rendersBeforeHover);
  });
});
