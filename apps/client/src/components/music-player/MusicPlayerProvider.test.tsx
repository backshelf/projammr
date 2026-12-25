import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import { StrictMode } from "react";
import { DEFAULT_PLAYER_INITIAL } from "./player-initial";
import type { PlaybackPolicy } from "@/lib/policies/playback";
import type { PlayerStore } from "./player-store";

const releaseMediaSession = mock();
const pause = mock();
const destroy = mock();
const setPolicy = mock();
const restoreQueue = mock();
const keepNow = mock();

function makeFakeStore(): PlayerStore {
  return {
    subscribe: () => () => {},
    getSnapshot: () => ({}) as ReturnType<PlayerStore["getSnapshot"]>,
    getServerSnapshot: () =>
      ({}) as ReturnType<PlayerStore["getServerSnapshot"]>,
    subscribeProgress: () => () => {},
    getProgress: () => 0,
    subscribeLoudness: () => () => {},
    subscribeSpectrum: () => () => {},
    subscribeGr: () => () => {},
    subscribeNotices: () => () => {},
    actions: {
      pause,
    } as unknown as PlayerStore["actions"],
    setPolicy,
    restoreQueue,
    keepNow,
    bindMediaSession: () => releaseMediaSession,
    destroy,
  };
}

const createPlayerStoreMock = mock(() => makeFakeStore());

mock.module("@/components/music-player/player-store", () => ({
  createPlayerStore: createPlayerStoreMock,
}));

mock.module("@/components/music-player/NowPlayingHost", () => ({
  NowPlayingHost: () => null,
}));

mock.module("@/components/music-player/LabNotices", () => ({
  LabNotices: () => null,
}));

mock.module("@/components/lab/MatchEqSyncHost", () => ({
  MatchEqSyncHost: () => null,
}));

mock.module("@/lib/policies/provider", () => ({
  usePlaybackPolicy: () => ({
    persistQueue: true,
    crossfadeSeconds: 0,
    seekSmallSeconds: 5,
    seekLargeSeconds: 15,
  }),
  useLabPolicy: () => ({
    normaliseTargetLufs: -14,
    keepEngaged: false,
    releaseDelayMs: 3000,
    rememberAuditions: true,
  }),
  useFeedbackPolicy: () => ({ undoWindowMs: 8000 }),
}));

const { MusicPlayerProvider } = await import("./MusicPlayerProvider");

describe("MusicPlayerProvider lifecycle", () => {
  beforeEach(() => {
    releaseMediaSession.mockClear();
    pause.mockClear();
    destroy.mockClear();
    setPolicy.mockClear();
    restoreQueue.mockClear();
    createPlayerStoreMock.mockClear();
  });

  afterEach(() => {
    cleanup();
  });

  it("destroys the player store on real unmount", async () => {
    const { unmount } = render(
      <MusicPlayerProvider initial={DEFAULT_PLAYER_INITIAL}>
        <div>child</div>
      </MusicPlayerProvider>
    );

    expect(destroy).not.toHaveBeenCalled();

    unmount();
    await Promise.resolve();

    expect(releaseMediaSession).toHaveBeenCalledTimes(1);
    expect(pause).toHaveBeenCalledTimes(1);
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it("writes the place in the track when the page goes, and keeps no queue without a listener", () => {
    const lastPolicy = () =>
      setPolicy.mock.calls.at(-1)?.[0] as { playback: PlaybackPolicy };
    const { unmount } = render(
      <MusicPlayerProvider initial={DEFAULT_PLAYER_INITIAL} listener={"u1"}>
        <div>child</div>
      </MusicPlayerProvider>
    );
    expect(lastPolicy().playback.persistQueue).toBe(true);
    expect(keepNow).not.toHaveBeenCalled();
    window.dispatchEvent(new Event("pagehide"));
    expect(keepNow).toHaveBeenCalledTimes(1);
    unmount();

    render(
      <MusicPlayerProvider initial={DEFAULT_PLAYER_INITIAL}>
        <div>child</div>
      </MusicPlayerProvider>
    );
    expect(lastPolicy().playback.persistQueue).toBe(false);
  });

  it("keeps the player store alive across StrictMode remount and destroys it only on real unmount", async () => {
    const { unmount } = render(
      <StrictMode>
        <MusicPlayerProvider initial={DEFAULT_PLAYER_INITIAL}>
          <div>child</div>
        </MusicPlayerProvider>
      </StrictMode>
    );

    await Promise.resolve();
    expect(destroy).not.toHaveBeenCalled();

    unmount();
    await Promise.resolve();
    expect(destroy).toHaveBeenCalledTimes(1);
  });
});
