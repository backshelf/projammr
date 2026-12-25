import { ENTITY_COMMANDS } from "@/components/commands/entity";
import { EntitySurfaceProvider } from "@/components/commands/entity-surface";
import type { CommentBackend } from "@/components/comments/comment-backend";
import { DEFAULT_POLICIES } from "@/lib/policies/policies";
import { PoliciesProvider } from "@/lib/policies/provider";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { useState } from "react";

mock.module("@/actions/comments", () => ({
  createComment: mock(),
  deleteComment: mock(),
  getCommentsForTarget: mock(),
  reopenComment: mock(),
  resolveComment: mock(),
  updateComment: mock(),
}));
mock.module("sonner", () => ({ toast: { error: mock() } }));

let currentAssetId = 9;
mock.module("@/components/music-player/player-hooks", () => ({
  useCurrentAssetId: () => currentAssetId,
  useHeardTrack: () =>
    currentAssetId === null ? null : { asset: { id: currentAssetId } },
  useHeardOffset: () => 0,
  useMusicPlayerStore: () => ({
    getProgress: () => 0,
    subscribeProgress: () => () => {},
  }),
  usePlayerActions: () => ({ seek: mock() }),
  useProgressFrames: () => {},
  writeText: () => {},
  useCurrentTrack: () => null,
  useDuration: () => 0,
}));

let hasSelected = true;
let panelComments: unknown[] = [];
let panelLoading = false;
let panelError: { error: string } | null = null;
const reloadCommentsMock = mock();
mock.module("@/components/track-audio/TrackAudioContext", () => ({
  useTrackAudio: () => {
    const [commentsOpen, setCommentsOpen] = useState(false);
    return {
      selected: hasSelected ? { id: 5, assetId: 9, version: 1 } : null,
      comments: panelComments,
      commentsLoading: panelLoading,
      commentsError: panelError,
      reloadComments: reloadCommentsMock,
      registerScrollTarget: () => {},
      commentsOpen,
      setCommentsOpen,
    };
  },
}));

const { CommentBackendProvider } =
  await import("@/components/comments/comment-backend");
const { CommandRegistry } = await import("@/components/commands/provider");
const { AudioCommentPanel } = await import("./AudioCommentPanel");

const originalWidth = window.innerWidth;
function setViewportWidth(width: number) {
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    writable: true,
    value: width,
  });
}

afterEach(() => {
  cleanup();
  hasSelected = true;
  currentAssetId = 9;
  panelComments = [];
  panelLoading = false;
  panelError = null;
  reloadCommentsMock.mockClear();
  setViewportWidth(originalWidth);
});

const backend = {
  list: mock(),
  create: mock(),
  update: mock(),
  remove: mock(),
} as unknown as CommentBackend;

function renderPage({
  withProvider = true,
  onSeek,
}: {
  withProvider?: boolean;
  onSeek?: (positionMs: number) => void;
} = {}) {
  const panel = (
    <PoliciesProvider policies={DEFAULT_POLICIES}>
      <CommentBackendProvider backend={backend}>
        <AudioCommentPanel onSeek={onSeek} />
      </CommentBackendProvider>
    </PoliciesProvider>
  );
  render(
    <CommandRegistry
      commands={ENTITY_COMMANDS}
      context={{ router: { push: mock() } } as never}
    >
      {withProvider ? (
        <EntitySurfaceProvider previousHref={null} nextHref={null}>
          {panel}
        </EntitySurfaceProvider>
      ) : (
        panel
      )}
    </CommandRegistry>
  );
}

function pressC() {
  act(() => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "c" }));
  });
}

const composer = () => screen.queryByPlaceholderText("Write a comment…");

describe("the open popover", () => {
  it("opens as a named dialog on desktop and a bottom sheet on mobile", async () => {
    setViewportWidth(1024);
    renderPage();

    fireEvent.click(screen.getByRole("button", { name: /comment/i }));
    expect(
      await screen.findByRole("dialog", { name: "Comments on v1" })
    ).toBeTruthy();

    cleanup();
    setViewportWidth(390);
    renderPage();

    const trigger = screen.getByRole("button", { name: "Comments on v1" });
    fireEvent.click(trigger);

    const dialog = await screen.findByRole("dialog", {
      name: "Comments on v1",
    });
    expect(dialog.getAttribute("data-side")).toBe("bottom");
  });

  it("shows clickable timecode stamps when the version is not loaded if onSeek is supplied", async () => {
    currentAssetId = 999;
    panelComments = [
      {
        id: 11,
        content: "Snare hits late",
        positionMs: 112_000,
        createdAt: "2026-09-02T00:00:00Z",
        updatedAt: "2026-09-02T00:00:00Z",
        resolvedAt: null,
        resolver: null,
        user: { id: "u1", name: "Alex", image: null },
        viewerCan: { amend: false, resolve: false },
        replies: [],
      },
    ];
    const onSeek = mock();
    renderPage({ onSeek });

    fireEvent.click(screen.getByRole("button", { name: /1 comment on v1/i }));
    const stamp = await screen.findByRole("button", { name: /1:52/ });
    fireEvent.click(stamp);
    expect(onSeek).toHaveBeenCalledWith(112_000);
  });
});

describe("the comment key", () => {
  it("opens the closed popover with the composer focused", async () => {
    renderPage();
    expect(composer()).toBeNull();

    pressC();

    const input = await screen.findByPlaceholderText("Write a comment…");
    await act(async () => {});
    expect(document.activeElement).toBe(input);
  });

  it("focuses the composer when the popover is already open", async () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /comment/i }));
    const input = await screen.findByPlaceholderText("Write a comment…");
    act(() => (document.activeElement as HTMLElement | null)?.blur());
    expect(document.activeElement).not.toBe(input);

    pressC();

    expect(document.activeElement).toBe(input);
  });

  it("is a no-op without a selected audio version or entity provider", () => {
    hasSelected = false;
    renderPage();
    pressC();
    expect(composer()).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();

    cleanup();
    hasSelected = true;
    renderPage({ withProvider: false });
    pressC();
    expect(composer()).toBeNull();
  });
});

describe("loading and error states", () => {
  it("renders loading skeletons inside the open panel without flashing empty copy", async () => {
    panelLoading = true;
    renderPage();

    fireEvent.click(screen.getByRole("button", { name: "Comments on v1" }));
    expect(
      await screen.findByRole("status", { name: "Loading comments" })
    ).toBeTruthy();
    expect(screen.queryByText("No comments yet.")).toBeNull();
  });

  it("renders an error banner with Retry while keeping the composer visible", async () => {
    panelError = { error: "Upstream timeout" };
    renderPage();

    fireEvent.click(screen.getByRole("button", { name: "Comments on v1" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByText("Failed to load v1 mix notes")).toBeTruthy();
    expect(screen.getByText("Upstream timeout")).toBeTruthy();
    expect(composer()).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(reloadCommentsMock).toHaveBeenCalledTimes(1);
  });
});
