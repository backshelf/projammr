import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import { StrictMode } from "react";
import { DEFAULT_PLAYER_INITIAL } from "./player-initial";
import type { PlayerStore } from "./player-store";

const releaseMediaSession = mock();
const pause = mock();
const destroy = mock();
const setPolicy = mock();
const restoreQueue = mock();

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
    actions: {
      pause,
    } as unknown as PlayerStore["actions"],
    setPolicy,
    restoreQueue,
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

mock.module("@/components/lab/MatchEqSyncHost", () => ({
  MatchEqSyncHost: () => null,
}));

mock.module("@/lib/policies/provider", () => ({
  usePlaybackPolicy: () => ({
    persistQueue: false,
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
