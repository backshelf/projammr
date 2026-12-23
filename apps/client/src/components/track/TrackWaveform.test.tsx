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
import type { MusicPlayerTrack } from "@/components/music-player/types";
import { TrackWaveform } from "@/components/track/TrackWaveform";
import { DEFAULT_POLICIES } from "@/lib/policies/policies";
import { PoliciesProvider } from "@/lib/policies/provider";
import { Profiler, type ReactNode } from "react";

let currentAssetId: number | null = null;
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
    getProgress: () => 0,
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
  cleanup();
  currentAssetId = null;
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
});
