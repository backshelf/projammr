import { afterEach, describe, expect, it, mock } from "bun:test";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { PropsWithChildren } from "react";
import type { ShareEntry } from "@/components/share/share-playables";
import type { ShareRoom } from "@/components/share/ShareRoom";

let isPlaying = false;
const select = mock();

const currentAssetIdStub = () => null;
const isPlayingStub = () => isPlaying;
const playerActionsStub = () => ({});
const commentThreadStub = () => ({});

mock.module("server-only", () => ({}));
mock.module("@/components/music-player/player-hooks", () => ({
  useCurrentAssetId: currentAssetIdStub,
  useIsPlaying: isPlayingStub,
  usePlayerActions: playerActionsStub,
}));
mock.module("@/components/art/ArtProvider", () => ({
  ArtProvider: ({ children }: PropsWithChildren) => <div>{children}</div>,
}));
mock.module("@/components/track-audio/AudioCommentSection", () => ({
  useCommentThread: commentThreadStub,
}));

const { ShareTrackList } = await import("./ShareTrackList");
const { ShareRoomContext } = await import("./ShareRoom");

const entry = (id: number, title: string): ShareEntry =>
  ({
    title,
    trackAudioId: id,
    assetId: id + 100,
    version: 2,
    durationMs: 125_000,
  }) as unknown as ShareEntry;

const renderList = (entries: ShareEntry[], over: Partial<ShareRoom> = {}) => {
  const room = {
    token: "tok",
    sharelink: { by: "Marlo", isDownloadsEnabled: false },
    entries,
    index: 0,
    loaded: false,
    artwork: null,
    select,
    ...over,
  } as unknown as ShareRoom;
  return render(
    <ShareRoomContext value={room}>
      <ShareTrackList />
    </ShareRoomContext>
  );
};

afterEach(() => {
  cleanup();
  isPlaying = false;
  select.mockClear();
});

describe("ShareTrackList", () => {
  it("draws nothing for a share of one track", () => {
    const { container } = renderList([entry(1, "Only")]);

    expect(container.textContent).toBe("");
  });

  it("marks only the current row and selects the row that is clicked", () => {
    renderList([entry(1, "First"), entry(2, "Second")], { index: 1 });

    const rows = screen.getAllByRole("button");
    expect(rows[0]?.getAttribute("aria-current")).toBeNull();
    expect(rows[1]?.getAttribute("aria-current")).toBe("true");

    fireEvent.click(rows[0]!);
    expect(select).toHaveBeenCalledWith(0);
  });

  it("puts a download beside every track, which does not start it", () => {
    renderList([entry(1, "First"), entry(2, "Second")], {
      sharelink: {
        by: "Marlo",
        isDownloadsEnabled: true,
      } as ShareRoom["sharelink"],
    });

    const links = screen.getAllByRole("link");
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "/share/tok/stream?id=1&download",
      "/share/tok/stream?id=2&download",
    ]);
    fireEvent.click(screen.getByRole("link", { name: "Download Second" }));
    expect(select).not.toHaveBeenCalled();
  });

  it("names a track's artists only where they differ from the share's", () => {
    renderList([
      { ...entry(1, "First"), artists: "Marlo" },
      { ...entry(2, "Second"), artists: "Marlo, Mia" },
    ]);

    expect(screen.queryByText("Marlo")).toBeNull();
    expect(screen.getByText("Marlo, Mia")).toBeTruthy();
  });
});
