import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useEffect, useState } from "react";
import type {
  PlayerActions,
  PlayerSnapshot,
  PlayerStore,
} from "@/components/music-player/player-store";
import type { MusicPlayerTrack } from "@/components/music-player/types";
import { DEFAULT_LAB } from "@/lib/dsp/lab-settings";

let dynamicMounts = 0;

function NowPlayingStub() {
  return <div data-testid="now-playing-stub" />;
}

mock.module("next/navigation", () => ({
  usePathname: () => "/project/1",
}));

mock.module("@/components/music-player/NowPlaying", () => ({
  default: NowPlayingStub,
}));

mock.module("next/dynamic", () => ({
  default: (loader: () => Promise<{ default: unknown }>) => {
    return function DynamicStub() {
      const [loaded, setLoaded] = useState(false);
      useEffect(() => {
        dynamicMounts += 1;
        void loader().then(() => setLoaded(true));
      }, []);
      return loaded ? <NowPlayingStub /> : null;
    };
  },
}));

const { NowPlayingHost, preloadNowPlaying } =
  await import("@/components/music-player/NowPlayingHost");
const { NowPlayingProvider, useNowPlaying } =
  await import("@/components/music-player/now-playing-context");
const { PlayerStoreContext } =
  await import("@/components/music-player/player-hooks");

const RESTORED_TRACK: MusicPlayerTrack = {
  ownerType: "track",
  ownerId: 10,
  projectId: 1,
  title: "Midnight",
  asset: { id: 50, name: "midnight.wav", assetPath: "/media/50" },
};

function makeStore(current: MusicPlayerTrack | null): PlayerStore {
  const snapshot: PlayerSnapshot = {
    current,
    upcoming: [],
    origin: null,
    isPlaying: false,
    duration: 180,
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
    actions: {} as PlayerActions,
    setPolicy: () => {},
    restoreQueue: () => {},
    keepNow: () => {},
    bindMediaSession: () => () => {},
    destroy: () => {},
  };
}

beforeEach(() => {
  dynamicMounts = 0;
});

afterEach(cleanup);

function Controls() {
  const { setOpen } = useNowPlaying();
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open
      </button>
      <button type="button" onClick={() => setOpen(false)}>
        Close
      </button>
    </>
  );
}

describe("NowPlayingHost", () => {
  it("does not mount NowPlaying when current track is restored while closed, and mounts and retains it once opened", async () => {
    const { rerender } = render(
      <PlayerStoreContext value={makeStore(null)}>
        <NowPlayingProvider>
          <NowPlayingHost />
          <Controls />
        </NowPlayingProvider>
      </PlayerStoreContext>
    );

    expect(screen.queryByTestId("now-playing-stub")).toBeNull();
    expect(dynamicMounts).toBe(0);

    // Restoring a track into the player store while the sheet is closed must not mount NowPlaying.
    rerender(
      <PlayerStoreContext value={makeStore(RESTORED_TRACK)}>
        <NowPlayingProvider>
          <NowPlayingHost />
          <Controls />
        </NowPlayingProvider>
      </PlayerStoreContext>
    );

    expect(screen.queryByTestId("now-playing-stub")).toBeNull();
    expect(dynamicMounts).toBe(0);

    // Opening the sheet mounts NowPlaying.
    fireEvent.click(screen.getByRole("button", { name: "Open" }));

    await waitFor(() =>
      expect(screen.getByTestId("now-playing-stub")).toBeTruthy()
    );
    expect(dynamicMounts).toBe(1);

    // Closing the sheet retains NowPlaying mounted so subsequent opens keep CoverMorph.
    fireEvent.click(screen.getByRole("button", { name: "Close" }));

    expect(screen.getByTestId("now-playing-stub")).toBeTruthy();
    expect(dynamicMounts).toBe(1);
  });

  it("exposes preloadNowPlaying to warm the chunk without throwing", () => {
    expect(() => preloadNowPlaying()).not.toThrow();
  });
});
