import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import type {
  CommentWithReplies,
  TrackAudioWithAsset,
} from "@workspace/api/api";

let currentSearch = "";
mock.module("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(currentSearch),
}));

const scrollToCommentMock = mock();
let commentsByAudioId = new Map<number, CommentWithReplies[]>();

mock.module("@/components/track-audio/AudioCommentSection", () => ({
  useCommentThread: (trackAudioId: number) => ({
    comments: commentsByAudioId.get(trackAudioId) ?? [],
    reload: mock(),
    commentMarks: [],
    registerScrollTarget: mock(),
    scrollToComment: scrollToCommentMock,
  }),
}));

const { TrackAudioProvider, useTrackAudio } =
  await import("./TrackAudioContext");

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

function Probe() {
  const { selected, commentsOpen } = useTrackAudio();
  return (
    <div>
      <span data-testid="version">{selected?.version ?? "none"}</span>
      <span data-testid="comments-open">{String(commentsOpen)}</span>
    </div>
  );
}

beforeEach(() => {
  currentSearch = "";
  scrollToCommentMock.mockClear();
  commentsByAudioId = new Map([
    [101, [{ id: 11, replies: [] } as unknown as CommentWithReplies]],
    [102, [{ id: 22, replies: [] } as unknown as CommentWithReplies]],
  ]);
});

afterEach(() => {
  cleanup();
});

describe("TrackAudioProvider URL sync", () => {
  it("updates selected version, opens comments, and scrolls when ?version= and ?comment= change after mount", async () => {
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
    await waitFor(() => {
      expect(scrollToCommentMock).toHaveBeenCalledWith(22);
    });
  });
});
