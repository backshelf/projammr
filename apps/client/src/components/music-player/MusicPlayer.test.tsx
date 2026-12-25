import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const setOpen = mock();
const setView = mock();
const openFromCover = mock();

mock.module("next/navigation", () => ({
  useRouter: () => ({ push: mock(), replace: mock() }),
  usePathname: () => "/project/1",
  useParams: () => ({ projectId: "1" }),
}));
mock.module("@/components/navigation/AppLink", () => ({
  AppLink: ({
    href,
    children,
  }: {
    href: string;
    children: React.ReactNode;
  }) => <a href={href}>{children}</a>,
}));
mock.module("@/components/music-player/now-playing-context", () => ({
  NowPlayingProvider: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
  useNowPlaying: () => ({
    open: false,
    setOpen,
    view: "player",
    setView,
    fromCover: false,
    coverInSheet: false,
    openFromCover,
  }),
}));

const { MiniPlayer } = await import("@/components/music-player/MiniPlayer");
const { MusicPlayer } = await import("@/components/music-player/MusicPlayer");
const { SecondaryControls, Transport } =
  await import("@/components/music-player/PlayerControls");
const { FloatingSidebarReveal } =
  await import("@/components/sidebar/SidebarReveal");
const { PlayerStoreContext } =
  await import("@/components/music-player/player-hooks");

import type {
  PlayerActions,
  PlayerSnapshot,
  PlayerStore,
} from "@/components/music-player/player-store";
import type { MusicPlayerTrack } from "@/components/music-player/types";
import { DEFAULT_LAB } from "@/lib/dsp/lab-settings";
import { SidebarProvider } from "@workspace/ui/components/sidebar";
import { TooltipProvider } from "@workspace/ui/components/tooltip";

function makeStore(
  current: MusicPlayerTrack | null,
  options: {
    speed?: number;
    shuffle?: boolean;
    bypass?: boolean;
    loadError?: { assetId: number; message: string } | null;
    retry?: ReturnType<typeof mock>;
    setLabBypass?: ReturnType<typeof mock>;
  } = {}
): PlayerStore {
  const {
    speed = 1,
    shuffle = false,
    bypass = false,
    loadError = null,
    retry = mock(),
    setLabBypass = mock(),
  } = options;
  const snapshot: PlayerSnapshot = {
    current,
    upcoming: [],
    origin: null,
    isPlaying: false,
    duration: 120,
    loadError,
    prefs: { volume: 1, muted: false, repeat: "off", shuffle },
    volumeControllable: true,
    compare: null,
    analyser: null,
    routed: false,
    lab: {
      settings: { ...DEFAULT_LAB, speed },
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
    getProgress: () => 45,
    subscribeLoudness: () => () => {},
    subscribeSpectrum: () => () => {},
    subscribeGr: () => () => {},
    subscribeNotices: () => () => {},
    actions: {
      seek: mock(),
      clear: mock(),
      togglePlay: mock(),
      next: mock(),
      prev: mock(),
      toggleShuffle: mock(),
      cycleRepeat: mock(),
      toggleMute: mock(),
      setVolume: mock(),
      setAudition: mock(),
      setSpeed: mock(),
      setLabBypass,
      retry,
    } as unknown as PlayerActions,
    setPolicy: () => {},
    restoreQueue: () => {},
    keepNow: () => {},
    bindMediaSession: () => () => {},
    destroy: () => {},
  };
}

const track: MusicPlayerTrack = {
  ownerType: "track",
  ownerId: 10,
  projectId: 1,
  title: "Night Mix",
  album: "Covers & Remixes",
  artists: ["Alex"],
  metadataResolved: true,
  asset: { id: 5, name: "night.wav", assetPath: "/media/5" },
  trackAudio: { id: 20, version: 4, isPrimary: true, lufs: -11 },
};

function wrap(
  store: PlayerStore,
  children: React.ReactNode,
  sidebarOpen = false
) {
  return (
    <TooltipProvider>
      <SidebarProvider open={sidebarOpen}>
        <PlayerStoreContext value={store}>{children}</PlayerStoreContext>
      </SidebarProvider>
    </TooltipProvider>
  );
}

beforeEach(() => {
  setOpen.mockClear();
  setView.mockClear();
  openFromCover.mockClear();
});

afterEach(cleanup);

describe("MusicPlayer", () => {
  it("hides the floating deck when idle or when sidebar is open, and renders it when collapsed with a track", () => {
    const { container, rerender } = render(
      wrap(makeStore(null), <MusicPlayer />, false)
    );
    expect(container.querySelector("[data-slot='music-player']")).toBeNull();

    rerender(wrap(makeStore(track), <MusicPlayer />, true));
    expect(container.querySelector("[data-slot='music-player']")).toBeNull();

    rerender(wrap(makeStore(track), <MusicPlayer />, false));
    const floatingDeck = container.querySelector(
      "[data-slot='music-player'][data-floating]"
    );
    expect(floatingDeck).toBeTruthy();
    expect(container.querySelector("[data-bare]")).toBeTruthy();
    expect(screen.getByText("Night Mix")).toBeTruthy();
    expect(screen.getByText("v4")).toBeTruthy();
  });

  it("docks cleanly in the sidebar when active and collapses to zero content when idle", () => {
    const { container, rerender } = render(
      wrap(makeStore(null), <MusicPlayer placement="sidebar" />, true)
    );
    expect(container.querySelector("[data-slot='music-player']")).toBeNull();

    rerender(wrap(makeStore(track), <MusicPlayer placement="sidebar" />, true));
    const sidebarDeck = container.querySelector("[data-slot='music-player']");
    expect(sidebarDeck).toBeTruthy();
    expect(sidebarDeck?.hasAttribute("data-floating")).toBe(false);
    expect(screen.getByText("Covers & Remixes · Alex")).toBeTruthy();
  });

  it("keeps a standalone Show sidebar pill visible when collapsed and idle", () => {
    const { rerender } = render(
      wrap(makeStore(null), <FloatingSidebarReveal />, false)
    );
    expect(screen.getByRole("button", { name: "Show sidebar" })).toBeTruthy();

    // Hidden once a track loads (the floating player deck owns the reveal control) or when expanded.
    rerender(wrap(makeStore(track), <FloatingSidebarReveal />, false));
    expect(screen.queryByRole("button", { name: "Show sidebar" })).toBeNull();

    rerender(wrap(makeStore(null), <FloatingSidebarReveal />, true));
    expect(screen.queryByRole("button", { name: "Show sidebar" })).toBeNull();
  });

  it("says what the Lab is doing for as long as it changes the sound, and turns it all off", () => {
    const setLabBypass = mock();
    const { rerender } = render(
      wrap(
        makeStore(track, { speed: 1.25, bypass: false, setLabBypass }),
        <MusicPlayer />
      )
    );

    fireEvent.click(
      screen.getByRole("button", { name: /^Lab on: 1.25×.*open the Lab$/ })
    );
    expect(setView).toHaveBeenCalledWith("lab");
    expect(setOpen).toHaveBeenCalledWith(true);
    fireEvent.click(screen.getByRole("button", { name: "Turn off the Lab" }));
    expect(setLabBypass).toHaveBeenCalledWith(true);

    rerender(
      wrap(makeStore(track, { speed: 1.25, bypass: true }), <MusicPlayer />)
    );
    expect(screen.queryByText(/Lab on/)).toBeNull();
  });

  it("opens on the artwork from the artwork, wherever the sheet was left", () => {
    render(wrap(makeStore(track), <MusicPlayer />));
    fireEvent.click(screen.getByRole("button", { name: "Now playing" }));
    expect(setView).toHaveBeenCalledWith("player");
    expect(setOpen).toHaveBeenCalledWith(true);
  });

  it("surfaces audio load errors with a one-click Retry action", () => {
    const retry = mock();
    render(
      wrap(
        makeStore(track, {
          loadError: { assetId: 5, message: "decode failed" },
          retry,
        }),
        <MusicPlayer />
      )
    );

    expect(screen.getByRole("alert")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("unmounts the desktop player deck on phone viewports", () => {
    const prev = window.innerWidth;
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 375,
    });
    try {
      const { container } = render(wrap(makeStore(track), <MusicPlayer />));
      expect(container.querySelector("[data-slot='music-player']")).toBeNull();
      expect(screen.queryByText("Night Mix")).toBeNull();
    } finally {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        value: prev,
      });
    }
  });
});

describe("MiniPlayer", () => {
  it("renders a clickable LAB indicator when Lab is altering sound", () => {
    render(
      wrap(makeStore(track, { speed: 1.25, bypass: false }), <MiniPlayer />)
    );

    const labButton = screen.getByRole("button", {
      name: "Lab active, open Lab",
    });
    expect(screen.getByText("Lab on: 1.25×")).toBeTruthy();
    expect(labButton.className).toContain("coarse:after:-inset-x-2");
    expect(labButton.className).toContain("coarse:after:-inset-y-3.5");
    expect(labButton.className).not.toContain("coarse:after:-inset-2");
    fireEvent.click(labButton);
    expect(setView).toHaveBeenCalledWith("lab");
    expect(setOpen).toHaveBeenCalledWith(true);
  });

  it("opens the Now Playing sheet when tapping the track button during normal playback", () => {
    const retry = mock();
    render(wrap(makeStore(track, { retry }), <MiniPlayer />));

    fireEvent.click(screen.getByRole("button", { name: /Now playing$/ }));
    expect(openFromCover).toHaveBeenCalledTimes(1);
    expect(retry).not.toHaveBeenCalled();
  });

  it("replaces Play with Retry and retries on track button tap when the loaded asset fails to decode", () => {
    const retry = mock();
    render(
      wrap(
        makeStore(track, {
          loadError: { assetId: 5, message: "decode failed" },
          retry,
        }),
        <MiniPlayer />
      )
    );

    fireEvent.click(screen.getByRole("button", { name: /Retry playback$/ }));
    expect(retry).toHaveBeenCalledTimes(1);
    expect(openFromCover).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(retry).toHaveBeenCalledTimes(2);
  });

  it("runs at most one active Scrub progress subscription when the sidebar is collapsed", () => {
    const activeListeners = new Set<(seconds: number) => void>();
    const store = makeStore(track);
    store.subscribeProgress = (listener) => {
      activeListeners.add(listener);
      return () => activeListeners.delete(listener);
    };

    render(
      wrap(
        store,
        <>
          <MusicPlayer placement="sidebar" />
          <MusicPlayer placement="floating" />
        </>,
        false
      )
    );

    expect(activeListeners.size).toBe(1);
  });
});

describe("PlayerControls accessibility", () => {
  it("hosts Playback speed slider and Reset button inside a non-menu Popover", async () => {
    const store = makeStore(track, { speed: 1.25 });
    render(wrap(store, <SecondaryControls.Overflow size="card" />));

    fireEvent.click(screen.getByRole("button", { name: "More controls" }));

    const speedSlider = await screen.findByRole("slider", {
      name: "Playback speed",
    });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(speedSlider).toBeTruthy();
    expect(speedSlider.closest("[role='menu']")).toBeNull();

    const resetButton = screen.getByRole("button", { name: "Reset" });
    expect(resetButton.closest("[role='menu']")).toBeNull();
    fireEvent.click(resetButton);
    expect(store.actions.setSpeed).toHaveBeenCalledWith(1);
  });

  it("renders a non-color active indicator alongside aria-pressed on full-size Shuffle", () => {
    const { rerender } = render(
      wrap(makeStore(track, { shuffle: false }), <Transport size="full" />)
    );

    const shuffleOff = screen.getByRole("button", { name: "Shuffle" });
    expect(shuffleOff.getAttribute("aria-pressed")).toBe("false");
    expect(shuffleOff.hasAttribute("data-active")).toBe(false);
    expect(
      shuffleOff.querySelector("[data-slot='active-indicator']")
    ).toBeNull();

    rerender(
      wrap(makeStore(track, { shuffle: true }), <Transport size="full" />)
    );

    const shuffleOn = screen.getByRole("button", { name: "Shuffle" });
    expect(shuffleOn.getAttribute("aria-pressed")).toBe("true");
    expect(shuffleOn.getAttribute("data-active")).toBe("true");
    expect(
      shuffleOn.querySelector("[data-slot='active-indicator']")
    ).toBeTruthy();
  });
});
