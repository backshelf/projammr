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
import type { ClippedBin } from "@workspace/dsp/offline";
import { Profiler, type ReactNode } from "react";

const mockClipping: ClippedBin[] = [
  { binIndex: 100, samples: 1, over: true },
  { binIndex: 200, samples: 5, over: true },
];

mock.module("@/components/track-audio/measures", () => ({
  useTrackAudioMeasure: (_id: number | null, measure: string) =>
    measure === "clipping" ? mockClipping : null,
  useTrackAudioDiff: () => null,
}));

const { LoudnessStrip } = await import("./LoudnessStrip");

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

function Wrapper({
  children,
  loudnessReferenceLufs = DEFAULT_POLICIES.visuals.loudnessReferenceLufs,
}: {
  children: ReactNode;
  loudnessReferenceLufs?: number;
}) {
  return (
    <PoliciesProvider
      policies={{
        ...DEFAULT_POLICIES,
        visuals: { ...DEFAULT_POLICIES.visuals, loudnessReferenceLufs },
      }}
    >
      <PlayerStoreContext value={createMockStore()}>
        {children}
      </PlayerStoreContext>
    </PoliciesProvider>
  );
}

afterEach(cleanup);

describe("LoudnessStrip", () => {
  it("renders gridlines, clipping ticks, and hover LUFS inspector without re-rendering on hover", async () => {
    const onSeek = mock();
    const onRender = mock();
    const { container } = render(
      <Profiler id="loudness" onRender={onRender}>
        <LoudnessStrip
          trackAudioId={1}
          curve={[-16, -8.4, -12]}
          durationSeconds={120}
          getSeconds={() => 0}
          onSeek={onSeek}
        />
      </Profiler>,
      { wrapper: Wrapper }
    );

    const slider = screen.getByRole("slider", {
      name: "Seek to a position in loudness",
    });

    // Reference + grid stops (−6, −14, −24)
    expect(screen.getByText("−6")).toBeTruthy();
    expect(screen.getByText("−14")).toBeTruthy();
    expect(screen.getByText("−24")).toBeTruthy();

    // Clipping ticks (--warn for TP>0, --danger for hard clip >= 3 samples)
    expect(container.querySelector(".bg-warn")).toBeTruthy();
    expect(container.querySelector(".bg-danger")).toBeTruthy();

    const rendersBeforeHover = onRender.mock.calls.length;

    // Hover inspector at midpoint (second 1 -> −8.4 LUFS, +5.6 vs −14)
    Object.defineProperty(slider, "getBoundingClientRect", {
      value: () => ({ left: 0, width: 100, top: 0, height: 56 }),
    });
    fireEvent.pointerEnter(slider, { pointerType: "mouse" });
    fireEvent.pointerMove(slider, {
      pointerType: "mouse",
      clientX: 50,
      clientY: 20,
    });
    await waitFor(() => {
      expect(screen.getByText(/−8\.4 LUFS \(\+5\.6 vs −14\)/)).toBeTruthy();
    });

    const ghost = container.querySelector<HTMLElement>(
      '[data-slot="timeline-hover-ghost"]'
    );
    expect(ghost?.style.transform).toBe("translateX(50.0000%)");
    expect(ghost?.style.left).toBe("");
    expect(ghost?.style.opacity).toBe("1");
    expect(onRender).toHaveBeenCalledTimes(rendersBeforeHover);

    fireEvent.pointerLeave(slider, { pointerType: "mouse" });
    expect(ghost?.style.opacity).toBe("0");
    expect(onRender).toHaveBeenCalledTimes(rendersBeforeHover);
  });

  it("suppresses fixed grid labels that would collide with a nearby viewer reference", () => {
    render(
      <Wrapper loudnessReferenceLufs={-9}>
        <LoudnessStrip
          trackAudioId={1}
          curve={[-12, -9, -10]}
          durationSeconds={120}
          getSeconds={() => 0}
          onSeek={mock()}
        />
      </Wrapper>
    );

    expect(screen.getByText("−9")).toBeTruthy();
    expect(screen.queryByText("−6")).toBeNull();
    expect(screen.getByText("−24")).toBeTruthy();

    cleanup();

    render(
      <Wrapper loudnessReferenceLufs={-20}>
        <LoudnessStrip
          trackAudioId={1}
          curve={[-22, -20, -18]}
          durationSeconds={120}
          getSeconds={() => 0}
          onSeek={mock()}
        />
      </Wrapper>
    );

    expect(screen.getByText("−6")).toBeTruthy();
    expect(screen.getByText("−20")).toBeTruthy();
    expect(screen.queryByText("−24")).toBeNull();
  });
});
