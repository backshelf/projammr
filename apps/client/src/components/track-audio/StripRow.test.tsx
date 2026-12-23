import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { PlayerStoreContext } from "@/components/music-player/player-hooks";
import type {
  PlayerActions,
  PlayerSnapshot,
  PlayerStore,
} from "@/components/music-player/player-store";
import { StripRow } from "@/components/track-audio/StripRow";
import { DEFAULT_POLICIES } from "@/lib/policies/policies";
import { PoliciesProvider } from "@/lib/policies/provider";
import type { ReactNode } from "react";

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

describe("StripRow", () => {
  it("uses h-6 on fine pointers and coarse:h-11 for a 44px touch target on coarse pointers", () => {
    render(
      <StripRow
        label="Loudness"
        durationSeconds={120}
        getSeconds={() => 0}
        onSeek={mock()}
      >
        <div />
      </StripRow>,
      { wrapper: Wrapper }
    );

    const slider = screen.getByRole("slider", {
      name: "Seek to a position in loudness",
    });
    expect(slider.className).toContain("h-6");
    expect(slider.className).toContain("coarse:h-11");
  });

  it("defers touch drag seeks until pointerup and renders a lifted readout pill", () => {
    const onSeek = mock();
    render(
      <StripRow
        label="Loudness"
        durationSeconds={120}
        getSeconds={() => 0}
        onSeek={onSeek}
        formatHoverReadout={(hover) =>
          `${Math.round(hover.seconds)}s · −10.8 LUFS`
        }
      >
        <div />
      </StripRow>,
      { wrapper: Wrapper }
    );

    const slider = screen.getByRole("slider", {
      name: "Seek to a position in loudness",
    });
    Object.defineProperty(slider, "getBoundingClientRect", {
      value: () => ({
        left: 0,
        right: 200,
        width: 200,
        top: 0,
        bottom: 44,
        height: 44,
      }),
    });

    fireEvent.pointerDown(slider, {
      pointerId: 1,
      pointerType: "touch",
      clientX: 40,
      clientY: 22,
    });
    fireEvent.pointerMove(slider, {
      pointerId: 1,
      pointerType: "touch",
      clientX: 100,
      clientY: 22,
    });

    expect(onSeek).not.toHaveBeenCalled();
    const pill = screen.getByText("60s · −10.8 LUFS");
    expect(pill.className).not.toContain("fine:block");
    expect(pill.className).toContain("bottom-full");

    fireEvent.pointerMove(slider, {
      pointerId: 1,
      pointerType: "touch",
      clientX: 150,
      clientY: 22,
    });
    expect(onSeek).not.toHaveBeenCalled();
    expect(screen.getByText("90s · −10.8 LUFS")).toBeTruthy();

    fireEvent.pointerUp(slider, {
      pointerId: 1,
      pointerType: "touch",
      clientX: 150,
      clientY: 22,
    });
    expect(onSeek).toHaveBeenCalledTimes(1);
    expect(onSeek).toHaveBeenCalledWith(90);
    expect(screen.queryByText("90s · −10.8 LUFS")).toBeNull();
  });

  it("hides the readout pill without seeking on pointercancel and yields vertical swipes to scroll", () => {
    const onSeek = mock();
    render(
      <StripRow
        label="Loudness"
        durationSeconds={120}
        getSeconds={() => 0}
        onSeek={onSeek}
      >
        <div />
      </StripRow>,
      { wrapper: Wrapper }
    );

    const slider = screen.getByRole("slider", {
      name: "Seek to a position in loudness",
    });
    Object.defineProperty(slider, "getBoundingClientRect", {
      value: () => ({
        left: 0,
        right: 200,
        width: 200,
        top: 0,
        bottom: 44,
        height: 44,
      }),
    });

    // Horizontal drag cancelled
    fireEvent.pointerDown(slider, {
      pointerId: 1,
      pointerType: "touch",
      clientX: 20,
      clientY: 22,
    });
    fireEvent.pointerMove(slider, {
      pointerId: 1,
      pointerType: "touch",
      clientX: 100,
      clientY: 22,
    });
    expect(screen.getByText("1:00")).toBeTruthy();

    fireEvent.pointerCancel(slider, {
      pointerId: 1,
      pointerType: "touch",
      clientX: 100,
      clientY: 22,
    });
    expect(screen.queryByText("1:00")).toBeNull();
    expect(onSeek).not.toHaveBeenCalled();

    // Vertical swipe yields to scroll
    fireEvent.pointerDown(slider, {
      pointerId: 2,
      pointerType: "touch",
      clientX: 50,
      clientY: 10,
    });
    fireEvent.pointerMove(slider, {
      pointerId: 2,
      pointerType: "touch",
      clientX: 52,
      clientY: 30,
    });
    fireEvent.pointerUp(slider, {
      pointerId: 2,
      pointerType: "touch",
      clientX: 52,
      clientY: 30,
    });
    expect(onSeek).not.toHaveBeenCalled();
  });

  it("keeps mouse hover previews restricted to fine: pointers when not dragging", async () => {
    render(
      <StripRow
        label="Loudness"
        durationSeconds={120}
        getSeconds={() => 0}
        onSeek={mock()}
      >
        <div />
      </StripRow>,
      { wrapper: Wrapper }
    );

    const slider = screen.getByRole("slider", {
      name: "Seek to a position in loudness",
    });
    Object.defineProperty(slider, "getBoundingClientRect", {
      value: () => ({
        left: 0,
        right: 200,
        width: 200,
        top: 0,
        bottom: 24,
        height: 24,
      }),
    });

    fireEvent.pointerMove(slider, {
      pointerType: "mouse",
      clientX: 100,
      clientY: 12,
    });
    const pill = await screen.findByText("1:00");
    expect(pill.className).toContain("hidden");
    expect(pill.className).toContain("fine:block");
    expect(pill.className).toContain("top-1");
  });
});
