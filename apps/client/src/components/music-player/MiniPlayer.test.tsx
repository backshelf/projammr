import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { stubGlobal, unstubAllGlobals } from "@workspace/test/globals";
import {
  expectLabelInName,
  getAccessibleName,
} from "@workspace/test/label-in-name";
import { CLOSED, coverArrived, OPENED_FROM_COVER } from "./now-playing-state";
import { NowPlayingProvider, useNowPlaying } from "./now-playing-context";

mock.module("next/navigation", () => ({
  usePathname: () => "/project/1/track/1",
}));

let capturedOnDragEnd:
  | ((
      event: unknown,
      info: { offset: { y: number }; velocity: { y: number } }
    ) => void)
  | null = null;

import * as motion from "@workspace/ui/lib/motion";

mock.module("@workspace/ui/lib/motion", () => ({
  ...motion,
  m: {
    ...motion.m,
    div: ({
      children,
      onDragEnd,
    }: {
      children: React.ReactNode;
      onDragEnd?: typeof capturedOnDragEnd;
    }) => {
      capturedOnDragEnd = onDragEnd ?? null;
      return <div>{children}</div>;
    },
  },
  useDragControls: () => ({ start: mock() }),
}));

mock.module("@workspace/ui/hooks/use-mobile", () => ({
  useIsMobile: () => true,
}));

const playing = {
  ownerType: "track",
  ownerId: 1,
  title: "Midnight",
  asset: { id: 10, name: "mix.wav", assetPath: "./mix.wav" },
};
mock.module("@/components/music-player/player-hooks", () => ({
  useCurrentTrack: () => playing,
  useHeardTrack: () => playing,
  useHeardSide: () => null,
  useCurrentArt: () => ({}),
  useIsPlaying: () => false,
  useLabAltering: () => false,
  useLabSummary: () => "Lab on",
  useLoadError: () => null,
  usePlayerActions: () => ({
    togglePlay: mock(),
    next: mock(),
    retry: mock(),
  }),
}));

mock.module("@/components/music-player/Scrub", () => ({
  Scrub: () => null,
}));

mock.module("@/components/music-player/CoverMorph", () => ({
  CoverMorph: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

const { MiniPlayer } = await import("./MiniPlayer");

afterEach(() => {
  cleanup();
  unstubAllGlobals();
  capturedOnDragEnd = null;
});

describe("MiniPlayer flick velocity and NowPlaying coverArrived guard", () => {
  it("converts Motion px/s velocity to px/ms before checking flickCommits", () => {
    let api!: ReturnType<typeof useNowPlaying>;
    function Probe() {
      api = useNowPlaying();
      return null;
    }

    render(
      <NowPlayingProvider>
        <MiniPlayer />
        <Probe />
      </NowPlayingProvider>
    );
    const trackButton = screen.getByRole("button", { name: /Midnight/ });
    expectLabelInName(trackButton);
    expect(getAccessibleName(trackButton)).toContain("Now playing");
    expect(capturedOnDragEnd).toBeTruthy();

    // 42px travel (> 40 FLICK_DISTANCE, < 48 PULL_REACH) with slow 100 px/s (0.1 px/ms < 0.6)
    // must NOT commit as a fast flick.
    act(() => {
      capturedOnDragEnd?.({}, { offset: { y: -42 }, velocity: { y: -100 } });
    });
    expect(api.open).toBe(false);

    // Fast 800 px/s (0.8 px/ms > 0.6) at 42px travel DOES commit.
    act(() => {
      capturedOnDragEnd?.({}, { offset: { y: -42 }, velocity: { y: -800 } });
    });
    expect(api.open).toBe(true);
    expect(api.fromCover).toBe(true);
  });

  it("guards coverArrived when closed and cancels pending openFromCover rAF on close/unmount", () => {
    expect(coverArrived(CLOSED)).toEqual(CLOSED);
    expect(coverArrived(OPENED_FROM_COVER)).toEqual({
      open: true,
      fromCover: true,
      coverInSheet: true,
    });

    const rafCallbacks = new Map<number, FrameRequestCallback>();
    let nextId = 1;
    const cancelMock = mock((id: number) => {
      rafCallbacks.delete(id);
    });
    stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      const id = nextId++;
      rafCallbacks.set(id, cb);
      return id;
    });
    stubGlobal("cancelAnimationFrame", cancelMock);

    let api!: ReturnType<typeof useNowPlaying>;
    function Probe() {
      api = useNowPlaying();
      return null;
    }

    const { unmount } = render(
      <NowPlayingProvider>
        <Probe />
      </NowPlayingProvider>
    );

    act(() => {
      api.openFromCover();
    });
    expect(rafCallbacks.size).toBe(1);

    // Closing before the rAF fires cancels the pending frame and leaves coverInSheet false.
    act(() => {
      api.setOpen(false);
    });
    expect(cancelMock).toHaveBeenCalledTimes(1);
    expect(api.open).toBe(false);
    expect(api.coverInSheet).toBe(false);

    // Unmounting with a pending openFromCover rAF also cancels it.
    act(() => {
      api.openFromCover();
    });
    unmount();
    expect(cancelMock).toHaveBeenCalledTimes(2);
  });
});
