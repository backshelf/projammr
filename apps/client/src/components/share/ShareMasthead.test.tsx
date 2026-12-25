import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { PropsWithChildren } from "react";
import type { Sharelink } from "@workspace/api/api";
import type { ShareEntry } from "@/components/share/share-playables";
import type { ShareRoom } from "@/components/share/ShareRoom";

const retry = mock();
const togglePlay = mock();
const start = mock();
const jumpToComment = mock();
let loadError: { assetId: number; message: string } | null = null;
let isPlaying = false;

const currentAssetIdStub = () => null;
const durationStub = () => 0;
const isPlayingStub = () => isPlaying;
const loadErrorStub = () => loadError;
const playerActionsStub = () => ({ retry, togglePlay });
const progressFramesStub = () => {};
const commentThreadStub = () => ({});

mock.module("server-only", () => ({}));
mock.module("@/components/music-player/player-hooks", () => ({
  useCurrentAssetId: currentAssetIdStub,
  useDuration: durationStub,
  useIsPlaying: isPlayingStub,
  useLoadError: loadErrorStub,
  usePlayerActions: playerActionsStub,
  useProgressFrames: progressFramesStub,
  writeAttribute: () => {},
  writeText: () => {},
}));
mock.module("@/components/music-player/PlayerControls", () => ({
  Transport: ({ size }: { size: string }) => (
    <div data-testid={"transport"} data-size={size} />
  ),
  SecondaryControls: {
    Volume: ({ size }: { size: string }) => (
      <div data-testid={"volume"} data-size={size} />
    ),
  },
}));
mock.module("@/components/track/TrackWaveform", () => ({
  TrackWaveform: ({
    assetId,
    durationSeconds,
    onPlay,
  }: {
    assetId: number;
    durationSeconds?: number;
    onPlay?: (seconds?: number) => void;
  }) => (
    <div
      data-testid={"wave"}
      data-asset-id={assetId}
      data-duration-seconds={durationSeconds}
      onClick={() => onPlay?.(42.5)}
    />
  ),
}));
mock.module("@/components/art/ArtProvider", () => ({
  ArtProvider: ({ children }: PropsWithChildren) => <div>{children}</div>,
}));
mock.module("@/components/track-audio/AudioCommentSection", () => ({
  useCommentThread: commentThreadStub,
}));

const { ShareMasthead } = await import("./ShareMasthead");
const { ShareRoomContext } = await import("./ShareRoom");

const entry = (assetId: number, title: string): ShareEntry =>
  ({
    title,
    trackAudioId: assetId - 100,
    assetId,
    peaks: [],
    version: 2,
    createdAt: null,
    durationMs: 125_000,
    playable: { asset: { assetPath: `/media/${assetId}?token=t` } },
  }) as unknown as ShareEntry;

const sharelink = (over: Partial<Sharelink> = {}): Sharelink =>
  ({
    entityType: "collection",
    title: "Demo Reel",
    by: "Marlo",
    description: null,
    isDownloadsEnabled: false,
    tracks: [
      { trackAudio: { id: 1, durationMs: 60_000 } },
      { trackAudio: { id: 2, durationMs: 65_000 } },
    ],
    ...over,
  }) as Sharelink;

const renderMasthead = (over: Partial<ShareRoom> = {}) => {
  const entries = over.entries ?? [entry(101, "First"), entry(102, "Second")];
  const room = {
    token: "tok",
    sharelink: sharelink(),
    viewerId: null,
    entries,
    index: 0,
    entry: entries[0],
    loaded: false,
    artwork: null,
    select: mock(),
    start,
    seek: mock(),
    jumpToComment,
    thread: { commentMarks: [] },
    ...over,
  } as unknown as ShareRoom;
  return render(
    <ShareRoomContext value={room}>
      <ShareMasthead />
    </ShareRoomContext>
  );
};

beforeEach(() => {
  loadError = null;
  isPlaying = false;
  retry.mockClear();
  togglePlay.mockClear();
  start.mockClear();
});
afterEach(cleanup);

describe("ShareMasthead", () => {
  it("says there is nothing to play, and draws no wave, when the share has no entries", () => {
    renderMasthead({ entries: [], entry: undefined });

    expect(screen.getByText("Nothing to play yet.")).toBeTruthy();
    expect(screen.queryByTestId("wave")).toBeNull();
  });

  it("shows the current asset's load error with Retry and ignores errors for other assets", () => {
    loadError = { assetId: 999, message: "decode failed" };
    const { unmount } = renderMasthead();
    expect(screen.getByTestId("wave").dataset.assetId).toBe("101");
    expect(
      screen.queryByText("This audio can't be played right now.")
    ).toBeNull();
    unmount();

    loadError = { assetId: 101, message: "decode failed" };
    renderMasthead();
    expect(
      screen.getByText("This audio can't be played right now.")
    ).toBeTruthy();
    expect(screen.queryByTestId("wave")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("shows full transport for a loaded multi-track share and hero play for unloaded or single-track shares", () => {
    const { unmount: unmountMulti } = renderMasthead({ loaded: true });
    expect(screen.getByTestId("transport").dataset.size).toBe("full");
    expect(screen.queryByRole("button", { name: /^Play / })).toBeNull();
    unmountMulti();

    const entries = [entry(101, "Only")];
    renderMasthead({ entries, entry: entries[0], loaded: true });
    expect(screen.queryByTestId("transport")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Play Only" }));
    expect(togglePlay).toHaveBeenCalledTimes(1);
    expect(start).not.toHaveBeenCalled();
  });

  it("starts the share from the hero button before it is the loaded queue", () => {
    renderMasthead({ loaded: false });

    fireEvent.click(screen.getByRole("button", { name: "Play First" }));
    expect(start).toHaveBeenCalledTimes(1);
    expect(togglePlay).not.toHaveBeenCalled();
  });

  it("offers the download link only when the share allows downloads", () => {
    const { unmount } = renderMasthead();
    expect(screen.queryByText(/^Download /)).toBeNull();
    unmount();

    renderMasthead({
      sharelink: sharelink({ isDownloadsEnabled: true }),
      entries: [entry(101, "First")],
    });
    expect(
      screen.getByRole("link", { name: "Download First" }).getAttribute("href")
    ).toBe("/share/tok/stream?id=1&download");
  });

  it("offers a collection's tracks together", () => {
    renderMasthead({ sharelink: sharelink({ isDownloadsEnabled: true }) });
    expect(
      screen
        .getByRole("link", { name: "Download all 2 tracks" })
        .getAttribute("href")
    ).toBe("/share/tok/download");
  });

  it("says whose music it is", () => {
    renderMasthead();
    expect(screen.getByText("Marlo")).toBeTruthy();
  });

  it("gives a track the same length above the title and beside the waveform", () => {
    renderMasthead({
      sharelink: sharelink({
        entityType: "track",
        tracks: [
          { trackAudio: { id: 1, durationMs: 401_700 } },
        ] as Sharelink["tracks"],
      }),
      entries: [{ ...entry(101, "First"), durationMs: 401_700 }],
    });
    const beside = screen.getByLabelText(/ total$/).textContent!;
    expect(screen.getByText(/^Shared track/).textContent).toContain(
      ` · ${beside}`
    );
  });

  it("passes entry durationSeconds to TrackWaveform and forwards tapped timestamp to start", () => {
    renderMasthead({ loaded: false });

    const wave = screen.getByTestId("wave");
    expect(wave.dataset.durationSeconds).toBe("125");

    fireEvent.click(wave);
    expect(start).toHaveBeenCalledWith(42.5);
  });

  it("requests the 256px cover with explicit dimensions and high fetchPriority", () => {
    const { container } = renderMasthead({
      artwork: {
        assetPath: "/share/tok/cover/1",
        accentHue: 20,
        accentChroma: 0.1,
      },
    });

    const img = container.querySelector("img");
    expect(img).not.toBeNull();
    expect(img?.getAttribute("src")).toBe("/share/tok/cover/1?w=256");
    expect(img?.getAttribute("width")).toBe("128");
    expect(img?.getAttribute("height")).toBe("128");
    expect(img?.getAttribute("fetchpriority")).toBe("high");
  });

  it("serves responsive 256w/1024w cover artwork with sizes and async decoding instead of hardcoding ?w=1024", () => {
    const { container } = renderMasthead({
      artwork: {
        assetPath: "/share/tok/cover.jpg",
        hue: 120,
        chroma: 0.1,
      } as unknown as ShareRoom["artwork"],
    });

    const img = container.querySelector("header img");
    expect(img).not.toBeNull();
    expect(img?.getAttribute("src")).toBe("/share/tok/cover.jpg?w=256");
    expect(img?.getAttribute("srcset")).toBe(
      "/share/tok/cover.jpg?w=256 256w, /share/tok/cover.jpg?w=1024 1024w"
    );
    expect(img?.getAttribute("sizes")).toBe("(max-width: 640px) 80px, 128px");
    expect(img?.getAttribute("decoding")).toBe("async");
  });

  it("spaces transport buttons and enlarges the download link on coarse pointers", () => {
    renderMasthead({
      loaded: true,
      sharelink: sharelink({ isDownloadsEnabled: true }),
    });

    const transportWrapper = screen.getByTestId("transport").parentElement;
    expect(transportWrapper?.className).toContain("gap-1");
    expect(transportWrapper?.className).toContain("coarse:gap-3");

    const downloadLink = screen.getByText("Download all 2 tracks").closest("a");
    expect(downloadLink?.className).toContain("coarse:min-h-11");
  });

  it("renders AmbientMotionToggle, toggles data-ambient='off', and persists only for signed-out visitors", () => {
    const originalStorage = globalThis.localStorage;
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => store.set(key, value),
      },
    });
    try {
      document.documentElement.removeAttribute("data-ambient");
      renderMasthead({ viewerId: null });
      const toggle = screen.getByRole("button", {
        name: "Pause ambient motion",
      });
      expect(toggle.getAttribute("aria-pressed")).toBe("false");

      fireEvent.click(toggle);
      expect(document.documentElement.getAttribute("data-ambient")).toBe("off");
      expect(store.get("pj-ambient")).toBe("off");

      cleanup();
      store.clear();
      document.documentElement.removeAttribute("data-ambient");
      renderMasthead({ viewerId: "user-1" });
      fireEvent.click(
        screen.getByRole("button", { name: "Pause ambient motion" })
      );
      expect(document.documentElement.getAttribute("data-ambient")).toBe("off");
      expect(store.has("pj-ambient")).toBe(false);
    } finally {
      document.documentElement.removeAttribute("data-ambient");
      Object.defineProperty(globalThis, "localStorage", {
        configurable: true,
        value: originalStorage,
      });
    }
  });
});
