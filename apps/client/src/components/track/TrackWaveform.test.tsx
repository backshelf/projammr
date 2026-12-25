import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { stubGlobal, unstubAllGlobals } from "@workspace/test/globals";
import { RESIZE_SETTLE_MS } from "@workspace/ui/lib/resize-observer";
import { afterEach, describe, expect, it, jest, mock } from "bun:test";
import { PlayerStoreContext } from "@/components/music-player/player-hooks";
import type {
  PlayerActions,
  PlayerSnapshot,
  PlayerStore,
} from "@/components/music-player/player-store";
import type { MusicPlayerTrack } from "@/components/music-player/types";
import { TrackWaveform } from "@/components/track/TrackWaveform";
import { DEFAULT_POLICIES } from "@/lib/policies/policies";
import { PoliciesProvider } from "@/lib/policies/provider";
import { Profiler, type ReactNode } from "react";

let currentAssetId: number | null = null;
let currentProgress = 0;
const playAt = mock();
const seek = mock();

function createMockStore(): PlayerStore {
  const snapshot = (): PlayerSnapshot =>
    ({
      current: currentAssetId
        ? {
            title: "Nightfall",
            artists: ["Alex"],
            asset: { id: currentAssetId, name: "n.wav", assetPath: "a/n.wav" },
            ownerId: 1,
            ownerType: "track",
          }
        : null,
      upcoming: [],
      isPlaying: false,
      duration: currentAssetId ? 120 : 0,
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
    getProgress: () => currentProgress,
    subscribeProgress: () => () => {},
    actions: { playAt, seek } as unknown as PlayerActions,
  } as unknown as PlayerStore;
}

const TRACK: MusicPlayerTrack = {
  title: "Nightfall",
  artists: ["Alex"],
  asset: { id: 10, name: "nightfall.wav", assetPath: "audio/10.wav" },
  ownerId: 1,
  ownerType: "track",
};

function Wrapper({ children }: { children: ReactNode }) {
  return (
    <PoliciesProvider policies={DEFAULT_POLICIES}>
      <PlayerStoreContext value={createMockStore()}>
        {children}
      </PlayerStoreContext>
    </PoliciesProvider>
  );
}

afterEach(() => {
  jest.useRealTimers();
  unstubAllGlobals();
  cleanup();
  currentAssetId = null;
  currentProgress = 0;
  playAt.mockClear();
  seek.mockClear();
});

describe("TrackWaveform", () => {
  it("renders comment pins on IdleWave and seeks-and-plays from clicked timestamp", () => {
    const onMarkerClick = mock();
    render(
      <TrackWaveform
        assetId={10}
        playerTrack={TRACK}
        peaks={[0.2, 0.5, 0.8, 0.4]}
        durationSeconds={120}
        commentMarks={[
          { id: 42, positionMs: 30_000, author: "Sam", excerpt: "Snare" },
        ]}
        onMarkerClick={onMarkerClick}
      />,
      { wrapper: Wrapper }
    );

    const pin = screen.getByRole("button", {
      name: "Comment by Sam at 0:30",
    });
    fireEvent.click(pin);
    expect(onMarkerClick).toHaveBeenCalledWith([42]);

    const waveBtn = screen.getByRole("button", {
      name: "Play Nightfall from the waveform",
    });
    Object.defineProperty(waveBtn, "getBoundingClientRect", {
      value: () => ({ left: 0, width: 200, top: 0, height: 80 }),
    });
    fireEvent.click(waveBtn, { clientX: 50, detail: 1 });
    expect(playAt).toHaveBeenCalledWith(TRACK, 30);
  });

  it("shows the clock before playback as well as during it, so Play moves nothing", () => {
    const wave = (
      <TrackWaveform
        assetId={10}
        playerTrack={TRACK}
        peaks={[0.2, 0.5, 0.8, 0.4]}
        durationSeconds={120}
      />
    );
    const idle = render(wave, { wrapper: Wrapper });
    expect(screen.queryByRole("slider")).toBeNull();
    const before = [screen.getByText("0:00"), screen.getByText("-2:00")].map(
      (time) => time.parentElement?.className
    );
    idle.unmount();

    currentAssetId = 10;
    render(wave, { wrapper: Wrapper });
    expect(screen.getByRole("slider")).toBeTruthy();
    expect(
      [screen.getByText("0:00"), screen.getByText("-2:00")].map(
        (time) => time.parentElement?.className
      )
    ).toEqual(before);
  });

  it("seeks on ActiveWave click", () => {
    currentAssetId = 10;
    render(
      <TrackWaveform
        assetId={10}
        playerTrack={TRACK}
        peaks={[0.2, 0.5, 0.8, 0.4]}
        durationSeconds={120}
      />,
      { wrapper: Wrapper }
    );

    const slider = screen.getByRole("slider", { name: "Seek" });
    expect(slider.getAttribute("aria-valuenow")).toBe("0");
    expect(slider.getAttribute("aria-valuetext")).toBe("0:00 of 2:00");
    Object.defineProperty(slider, "getBoundingClientRect", {
      value: () => ({ left: 0, width: 200, top: 0, height: 80 }),
    });
    fireEvent.click(slider, { clientX: 100, detail: 1 });
    expect(seek).toHaveBeenCalledWith(60);
  });

  it("provides valid initial aria-valuenow and aria-valuetext on ActiveWave when duration is 0", () => {
    currentAssetId = 10;
    const zeroDurationStore = createMockStore();
    const baseSnapshot = zeroDurationStore.getSnapshot();
    const zeroSnapshot = { ...baseSnapshot, duration: 0 };
    zeroDurationStore.getSnapshot = () => zeroSnapshot;
    zeroDurationStore.getServerSnapshot = () => zeroSnapshot;

    render(
      <PoliciesProvider policies={DEFAULT_POLICIES}>
        <PlayerStoreContext value={zeroDurationStore}>
          <TrackWaveform
            assetId={10}
            playerTrack={TRACK}
            peaks={[0.2, 0.5, 0.8, 0.4]}
            durationSeconds={0}
          />
        </PlayerStoreContext>
      </PoliciesProvider>
    );

    const slider = screen.getByRole("slider", { name: "Seek" });
    expect(slider.getAttribute("aria-valuenow")).toBe("0");
    expect(slider.getAttribute("aria-valuetext")).toBe("0:00");
  });

  it("forwards the tapped timestamp to onPlay when starting from an idle wave", () => {
    const onPlay = mock();
    render(
      <TrackWaveform
        assetId={10}
        playerTrack={TRACK}
        peaks={[0.2, 0.5, 0.8, 0.4]}
        durationSeconds={120}
        onPlay={onPlay}
      />,
      { wrapper: Wrapper }
    );

    const waveBtn = screen.getByRole("button", {
      name: "Play Nightfall from the waveform",
    });
    Object.defineProperty(waveBtn, "getBoundingClientRect", {
      value: () => ({ left: 0, width: 200, top: 0, height: 80 }),
    });
    fireEvent.click(waveBtn, { clientX: 150, detail: 1 });
    expect(onPlay).toHaveBeenCalledWith(90);
    expect(playAt).not.toHaveBeenCalled();
  });

  it("updates hover ghost via transform and pill data-align with zero React re-renders", async () => {
    currentAssetId = 10;
    const onRender = mock();
    const { container } = render(
      <Profiler id="waveform" onRender={onRender}>
        <TrackWaveform
          assetId={10}
          playerTrack={TRACK}
          peaks={[0.2, 0.5, 0.8, 0.4]}
          durationSeconds={120}
        />
      </Profiler>,
      { wrapper: Wrapper }
    );

    const slider = screen.getByRole("slider", { name: "Seek" });
    Object.defineProperty(slider, "getBoundingClientRect", {
      value: () => ({ left: 0, width: 200, top: 0, height: 80 }),
    });

    const rendersBeforeHover = onRender.mock.calls.length;
    const ghost = container.querySelector<HTMLElement>(
      '[data-slot="timeline-hover-ghost"]'
    );
    const pill = container.querySelector<HTMLElement>(
      '[data-slot="timeline-hover-pill"]'
    );

    // Near left edge (< 0.15 -> start)
    fireEvent.pointerEnter(slider, { pointerType: "mouse" });
    fireEvent.pointerMove(slider, {
      pointerType: "mouse",
      clientX: 20,
      clientY: 40,
    });
    await waitFor(() => {
      expect(pill?.textContent).toBe("0:12");
    });
    expect(ghost?.style.transform).toBe("translateX(10.0000%)");
    expect(ghost?.style.left).toBe("");
    expect(ghost?.style.opacity).toBe("1");
    expect(pill?.getAttribute("data-align")).toBe("start");

    // Middle (0.5 -> center)
    fireEvent.pointerMove(slider, {
      pointerType: "mouse",
      clientX: 100,
      clientY: 40,
    });
    await waitFor(() => {
      expect(pill?.textContent).toBe("1:00");
    });
    expect(ghost?.style.transform).toBe("translateX(50.0000%)");
    expect(pill?.getAttribute("data-align")).toBe("center");

    // Near right edge (> 0.85 -> end)
    fireEvent.pointerMove(slider, {
      pointerType: "mouse",
      clientX: 180,
      clientY: 40,
    });
    await waitFor(() => {
      expect(pill?.textContent).toBe("1:48");
    });
    expect(ghost?.style.transform).toBe("translateX(90.0000%)");
    expect(pill?.getAttribute("data-align")).toBe("end");

    // Leave hides ghost
    fireEvent.pointerLeave(slider, { pointerType: "mouse" });
    expect(ghost?.style.opacity).toBe("0");
    expect(onRender).toHaveBeenCalledTimes(rendersBeforeHover);
  });

  it("defers drag seek until pointerup and preserves keyboard seeking on ActiveWave", () => {
    currentAssetId = 10;
    render(
      <TrackWaveform
        assetId={10}
        playerTrack={TRACK}
        peaks={[0.2, 0.5, 0.8, 0.4]}
        durationSeconds={120}
      />,
      { wrapper: Wrapper }
    );

    const slider = screen.getByRole("slider", { name: "Seek" });
    Object.defineProperty(slider, "getBoundingClientRect", {
      value: () => ({ left: 0, width: 200, top: 0, height: 80 }),
    });

    fireEvent.pointerDown(slider, {
      pointerId: 1,
      pointerType: "mouse",
      button: 0,
      clientX: 20,
      clientY: 40,
    });
    fireEvent.pointerMove(slider, {
      pointerId: 1,
      pointerType: "mouse",
      clientX: 80,
      clientY: 40,
    });
    expect(seek).not.toHaveBeenCalled();

    fireEvent.pointerUp(slider, {
      pointerId: 1,
      pointerType: "mouse",
      clientX: 100,
      clientY: 40,
    });
    expect(seek).toHaveBeenCalledTimes(1);
    expect(seek).toHaveBeenCalledWith(60);

    seek.mockClear();
    fireEvent.keyDown(slider, { key: "End" });
    expect(seek).toHaveBeenCalledWith(120);
    fireEvent.keyDown(slider, { key: "Home" });
    expect(seek).toHaveBeenCalledWith(0);
  });

  it("defers ActiveWave touch seeks until pointerup while updating --played, clocks, and lifted timecode pill", () => {
    currentAssetId = 10;
    currentProgress = 30;
    render(
      <TrackWaveform
        assetId={10}
        playerTrack={TRACK}
        peaks={[0.2, 0.5, 0.8, 0.4]}
        durationSeconds={120}
      />,
      { wrapper: Wrapper }
    );

    const slider = screen.getByRole("slider", { name: "Seek" });
    Object.defineProperty(slider, "getBoundingClientRect", {
      value: () => ({
        left: 0,
        right: 200,
        width: 200,
        top: 0,
        bottom: 80,
        height: 80,
      }),
    });

    expect(slider.getAttribute("aria-valuenow")).toBe("30");
    expect(screen.getByText("0:30")).toBeTruthy();

    fireEvent.pointerDown(slider, {
      pointerId: 1,
      pointerType: "touch",
      clientX: 40,
      clientY: 40,
    });
    fireEvent.pointerMove(slider, {
      pointerId: 1,
      pointerType: "touch",
      clientX: 100,
      clientY: 40,
    });

    expect(seek).not.toHaveBeenCalled();
    expect(slider.getAttribute("aria-valuenow")).toBe("60");
    expect(slider.style.getPropertyValue("--played")).toBe("80");
    const pills = screen.getAllByText("1:00");
    const floatingPill = pills.find((el) =>
      el.className.includes("bottom-full")
    );
    expect(floatingPill).toBeTruthy();
    expect(floatingPill?.parentElement?.className).not.toContain("fine:block");

    fireEvent.pointerMove(slider, {
      pointerId: 1,
      pointerType: "touch",
      clientX: 150,
      clientY: 40,
    });
    expect(seek).not.toHaveBeenCalled();
    expect(slider.getAttribute("aria-valuenow")).toBe("90");
    expect(slider.style.getPropertyValue("--played")).toBe("120");

    fireEvent.pointerUp(slider, {
      pointerId: 1,
      pointerType: "touch",
      clientX: 150,
      clientY: 40,
    });
    expect(seek).toHaveBeenCalledTimes(1);
    expect(seek).toHaveBeenCalledWith(90);
    // Floating pill hides immediately on release.
    expect(
      screen
        .queryAllByText("1:30")
        .find((el) => el.className.includes("bottom-full"))
    ).toBeUndefined();
  });

  it("restores live playback playhead without seeking when ActiveWave touch drag is cancelled", () => {
    currentAssetId = 10;
    currentProgress = 30;
    render(
      <TrackWaveform
        assetId={10}
        playerTrack={TRACK}
        peaks={[0.2, 0.5, 0.8, 0.4]}
        durationSeconds={120}
      />,
      { wrapper: Wrapper }
    );

    const slider = screen.getByRole("slider", { name: "Seek" });
    Object.defineProperty(slider, "getBoundingClientRect", {
      value: () => ({
        left: 0,
        right: 200,
        width: 200,
        top: 0,
        bottom: 80,
        height: 80,
      }),
    });

    fireEvent.pointerDown(slider, {
      pointerId: 1,
      pointerType: "touch",
      clientX: 40,
      clientY: 40,
    });
    fireEvent.pointerMove(slider, {
      pointerId: 1,
      pointerType: "touch",
      clientX: 150,
      clientY: 40,
    });
    expect(slider.getAttribute("aria-valuenow")).toBe("90");
    expect(slider.style.getPropertyValue("--played")).toBe("120");

    fireEvent.pointerCancel(slider, {
      pointerId: 1,
      pointerType: "touch",
      clientX: 150,
      clientY: 40,
    });
    expect(seek).not.toHaveBeenCalled();
    expect(slider.getAttribute("aria-valuenow")).toBe("30");
    expect(slider.style.getPropertyValue("--played")).toBe("40");
    expect(screen.getByText("0:30")).toBeTruthy();
  });

  it("defers IdleWave touch playAt until pointerup with a live floating timecode pill", () => {
    render(
      <TrackWaveform
        assetId={10}
        playerTrack={TRACK}
        peaks={[0.2, 0.5, 0.8, 0.4]}
        durationSeconds={120}
      />,
      { wrapper: Wrapper }
    );

    const waveBtn = screen.getByRole("button", {
      name: "Play Nightfall from the waveform",
    });
    Object.defineProperty(waveBtn, "getBoundingClientRect", {
      value: () => ({
        left: 0,
        right: 200,
        width: 200,
        top: 0,
        bottom: 80,
        height: 80,
      }),
    });

    fireEvent.pointerDown(waveBtn, {
      pointerId: 1,
      pointerType: "touch",
      clientX: 20,
      clientY: 40,
    });
    fireEvent.pointerMove(waveBtn, {
      pointerId: 1,
      pointerType: "touch",
      clientX: 100,
      clientY: 40,
    });
    expect(playAt).not.toHaveBeenCalled();
    const pill = screen.getByText("1:00");
    expect(pill.className).toContain("bottom-full");
    expect(pill.parentElement?.className).not.toContain("fine:block");

    fireEvent.pointerMove(waveBtn, {
      pointerId: 1,
      pointerType: "touch",
      clientX: 150,
      clientY: 40,
    });
    expect(playAt).not.toHaveBeenCalled();
    expect(screen.getByText("1:30")).toBeTruthy();

    fireEvent.pointerUp(waveBtn, {
      pointerId: 1,
      pointerType: "touch",
      clientX: 150,
      clientY: 40,
    });
    expect(playAt).toHaveBeenCalledTimes(1);
    expect(playAt).toHaveBeenCalledWith(TRACK, 90);
    expect(screen.queryByText("1:30")).toBeNull();
  });

  it("keeps WaveHoverGhost restricted to fine: pointers during mouse hover", async () => {
    render(
      <TrackWaveform
        assetId={10}
        playerTrack={TRACK}
        peaks={[0.2, 0.5, 0.8, 0.4]}
        durationSeconds={120}
      />,
      { wrapper: Wrapper }
    );

    const waveBtn = screen.getByRole("button", {
      name: "Play Nightfall from the waveform",
    });
    Object.defineProperty(waveBtn, "getBoundingClientRect", {
      value: () => ({
        left: 0,
        right: 200,
        width: 200,
        top: 0,
        bottom: 80,
        height: 80,
      }),
    });

    fireEvent.pointerMove(waveBtn, {
      pointerType: "mouse",
      clientX: 100,
      clientY: 40,
    });
    const pill = await screen.findByText("1:00");
    expect(pill.className).toContain("top-1");
    expect(pill.className).toContain("hidden");
    expect(pill.className).toContain("fine:block");
  });

  it("coalesces rapid ResizeObserver width changes into one settled waveform resampling render", () => {
    jest.useFakeTimers();
    const roCallbacks: ResizeObserverCallback[] = [];
    stubGlobal(
      "ResizeObserver",
      class {
        constructor(cb: ResizeObserverCallback) {
          roCallbacks.push(cb);
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    );

    const notifyResize = (width: number) => {
      for (const cb of roCallbacks) {
        cb(
          [
            {
              contentRect: { width, height: 80 } as DOMRectReadOnly,
            } as ResizeObserverEntry,
          ],
          {} as ResizeObserver
        );
      }
    };

    const onRender = mock();
    render(
      <Profiler id="waveform-resize" onRender={onRender}>
        <TrackWaveform
          assetId={10}
          playerTrack={TRACK}
          peaks={[0.2, 0.5, 0.8, 0.4, 0.6, 0.3, 0.9, 0.1]}
          durationSeconds={120}
        />
      </Profiler>,
      { wrapper: Wrapper }
    );

    // First non-zero resize commits immediately.
    act(() => {
      notifyResize(320);
    });
    const rendersAfterInitial = onRender.mock.calls.length;

    // Rapid resize updates coalesce until settle.
    act(() => {
      for (const width of [360, 420, 480, 560, 640]) {
        notifyResize(width);
        jest.advanceTimersByTime(30);
      }
    });
    expect(onRender).toHaveBeenCalledTimes(rendersAfterInitial);

    act(() => {
      jest.advanceTimersByTime(RESIZE_SETTLE_MS);
    });
    expect(onRender).toHaveBeenCalledTimes(rendersAfterInitial + 1);
  });
});
