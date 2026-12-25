import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import type {
  ActionError,
  CommentWithReplies,
  TrackAudioWithAsset,
} from "@workspace/api/api";
import { audioCommentStore } from "@/components/comments/comment-store";

import * as nextNavigation from "next/navigation";

let currentSearch = "";
mock.module("next/navigation", () => ({
  ...nextNavigation,
  useSearchParams: () => new URLSearchParams(currentSearch),
}));

let listHandler: (
  targetType: string,
  targetId: number
) => Promise<CommentWithReplies[] | ActionError> = async () => [];

mock.module("@/actions/comments", () => ({
  createComment: mock(),
  deleteComment: mock(),
  getCommentsForTarget: (targetType: string, targetId: number) =>
    listHandler(targetType, targetId),
  reopenComment: mock(),
  resolveComment: mock(),
  updateComment: mock(),
}));

const { TrackAudioProvider, useTrackAudio } =
  await import("./TrackAudioContext");
const { useCommentThread } = await import("./AudioCommentSection");

const V1 = {
  id: 101,
  version: 1,
  isPrimary: true,
  assetId: 1,
  asset: { id: 1, name: "v1.wav", assetPath: "./v1.wav" },
} as unknown as TrackAudioWithAsset;

const V2 = {
  id: 102,
  version: 2,
  isPrimary: false,
  assetId: 2,
  asset: { id: 2, name: "v2.wav", assetPath: "./v2.wav" },
} as unknown as TrackAudioWithAsset;

const makeComment = (
  id: number,
  targetId: number,
  positionMs: number | null = null
): CommentWithReplies =>
  ({
    id,
    content: `comment ${id}`,
    targetType: "track_audio",
    targetId,
    parentId: null,
    positionMs,
    createdAt: "2026-10-01T10:00:00.000Z",
    resolvedAt: null,
    resolvedBy: null,
    resolver: null,
    user: { id: "u1", name: "Ada" },
    viewerCan: { amend: false, resolve: true },
    replies: [],
  }) as unknown as CommentWithReplies;

function Probe() {
  const {
    selected,
    comments,
    commentsLoading,
    commentsError,
    commentMarks,
    commentsOpen,
    linkedCommentId,
  } = useTrackAudio();

  return (
    <div>
      <span data-testid="version">{selected?.version ?? "none"}</span>
      <span data-testid="comments-open">{String(commentsOpen)}</span>
      <span data-testid="comments-count">{comments.length}</span>
      <span data-testid="marks-count">{commentMarks.length}</span>
      <span data-testid="comments-loading">{String(commentsLoading)}</span>
      <span data-testid="comments-error">{commentsError?.error ?? ""}</span>
      <span data-testid="linked">{String(linkedCommentId)}</span>
    </div>
  );
}

beforeEach(() => {
  currentSearch = "";
  audioCommentStore.reset();
  const byId = new Map<number, CommentWithReplies[]>([
    [101, [makeComment(11, 101, 5_000)]],
    [102, [makeComment(22, 102, 12_000)]],
  ]);
  listHandler = async (_type, id) => byId.get(id) ?? [];
});

afterEach(() => {
  cleanup();
  audioCommentStore.reset();
});

describe("TrackAudioProvider URL sync", () => {
  it("updates selected version, opens comments, and names the linked one when ?version= and ?comment= change after mount", async () => {
    currentSearch = "version=1";
    const view = render(
      <TrackAudioProvider audios={[V1, V2]} primaryAudio={V1}>
        <Probe />
      </TrackAudioProvider>
    );

    expect(screen.getByTestId("version").textContent).toBe("1");
    expect(screen.getByTestId("comments-open").textContent).toBe("false");

    currentSearch = "version=2&comment=22";
    view.rerender(
      <TrackAudioProvider audios={[V1, V2]} primaryAudio={V1}>
        <Probe />
      </TrackAudioProvider>
    );

    expect(screen.getByTestId("version").textContent).toBe("2");
    expect(screen.getByTestId("comments-open").textContent).toBe("true");
    expect(screen.getByTestId("linked").textContent).toBe("22");
    await waitFor(() =>
      expect(screen.getByTestId("comments-count").textContent).toBe("1")
    );
  });

  it("leaves the panel shut for a comment on the song, which is not in it", () => {
    currentSearch = "songComment=9";
    render(
      <TrackAudioProvider audios={[V1, V2]} primaryAudio={V1}>
        <Probe />
      </TrackAudioProvider>
    );
    expect(screen.getByTestId("comments-open").textContent).toBe("false");
    expect(screen.getByTestId("linked").textContent).toBe("null");
  });
});

describe("TrackAudioProvider shared store synchronization", () => {
  it("updates TrackAudioContext comments and waveform marks immediately when another surface reloads", async () => {
    let rows = [makeComment(11, 101, 5_000)];
    listHandler = async () => rows;

    function NowPlayingSibling() {
      const thread = useCommentThread(101);
      return (
        <button type="button" onClick={thread.reload}>
          Reload NowPlaying
        </button>
      );
    }

    render(
      <>
        <TrackAudioProvider audios={[V1, V2]} primaryAudio={V1}>
          <Probe />
        </TrackAudioProvider>
        <NowPlayingSibling />
      </>
    );

    await waitFor(() =>
      expect(screen.getByTestId("comments-count").textContent).toBe("1")
    );
    expect(screen.getByTestId("marks-count").textContent).toBe("1");

    rows = [...rows, makeComment(12, 101, 24_000)];
    fireEvent.click(screen.getByRole("button", { name: "Reload NowPlaying" }));

    await waitFor(() =>
      expect(screen.getByTestId("comments-count").textContent).toBe("2")
    );
    expect(screen.getByTestId("marks-count").textContent).toBe("2");
  });

  it("propagates commentsError when the fetch fails", async () => {
    listHandler = async () => ({ error: "Fetch failed" });

    render(
      <TrackAudioProvider audios={[V1]} primaryAudio={V1}>
        <Probe />
      </TrackAudioProvider>
    );

    await waitFor(() =>
      expect(screen.getByTestId("comments-error").textContent).toBe(
        "Fetch failed"
      )
    );
    expect(screen.getByTestId("comments-loading").textContent).toBe("false");
  });
});
