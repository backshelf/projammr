import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { DEFAULT_POLICIES } from "@/lib/policies/policies";
import { PoliciesProvider } from "@/lib/policies/provider";
import type { CommentBackend } from "@/components/comments/comment-backend";
import { audioCommentStore } from "@/components/comments/comment-store";
import type { ActionError, CommentWithReplies } from "@workspace/api/api";
import type { ReactNode } from "react";

mock.module("@/actions/comments", () => ({
  createComment: mock(),
  deleteComment: mock(),
  getCommentsForTarget: mock(),
  reopenComment: mock(),
  resolveComment: mock(),
  updateComment: mock(),
}));
mock.module("sonner", () => ({ toast: { error: mock() } }));

const LOADED_ASSET = 9;
mock.module("@/components/music-player/player-hooks", () => ({
  useCurrentAssetId: () => LOADED_ASSET,
  useHeardTrack: () => ({ asset: { id: LOADED_ASSET } }),
  useHeardOffset: () => 0,
  useMusicPlayerStore: () => ({
    getProgress: () => 0,
    subscribeProgress: () => () => {},
  }),
  usePlayerActions: () => ({ seek: mock() }),
  useProgressFrames: () => {},
  writeText: () => {},
  // The compose scope's push (`commands/provider.tsx`) imports these two at
  // module load; unused here, but the named import fails without them.
  useCurrentTrack: () => null,
  useDuration: () => 0,
}));

const { CommentBackendProvider } =
  await import("@/components/comments/comment-backend");
const { resetDrafts } = await import("@/components/comments/comment-drafts");
const { AudioCommentSection, useCommentThread } =
  await import("./AudioCommentSection");

afterEach(() => {
  cleanup();
  resetDrafts();
  audioCommentStore.reset();
});

const backend = {
  list: mock(),
  create: mock(),
  update: mock(),
  remove: mock(),
} as unknown as CommentBackend;

function renderSection({
  assetId = LOADED_ASSET,
  audioCommentPinned,
}: {
  assetId?: number;
  audioCommentPinned?: boolean;
} = {}) {
  const policies =
    audioCommentPinned === undefined
      ? DEFAULT_POLICIES
      : {
          ...DEFAULT_POLICIES,
          shell: { ...DEFAULT_POLICIES.shell, audioCommentPinned },
        };
  render(
    <PoliciesProvider policies={policies}>
      <CommentBackendProvider backend={backend}>
        <AudioCommentSection
          trackAudioId={5}
          assetId={assetId}
          comments={[]}
          onCommentsChange={() => {}}
          registerScrollTarget={() => {}}
        />
      </CommentBackendProvider>
    </PoliciesProvider>
  );
}

describe("AudioCommentSection's time", () => {
  const openComposer = () =>
    act(() => screen.getByPlaceholderText("Write a comment…").focus());

  it("starts a comment on the loaded audio at the playhead, by default", () => {
    renderSection();
    openComposer();
    expect(screen.getByRole("button", { name: /^At 0:00/ })).toBeTruthy();
  });

  it("starts it with no time when the viewer's policy does not pin", () => {
    renderSection({ audioCommentPinned: false });
    openComposer();
    expect(screen.getByRole("button", { name: "Add a time" })).toBeTruthy();
  });

  it("starts it with no time on audio that is not loaded, and still offers one", () => {
    renderSection({ assetId: LOADED_ASSET + 1 });
    openComposer();
    expect(screen.queryByRole("button", { name: /^At / })).toBeNull();
    expect(screen.getByRole("button", { name: "Add a time" })).toBeTruthy();
  });
});

const makeComment = (
  id: number,
  targetId: number,
  content: string,
  positionMs: number | null = 15_000
): CommentWithReplies =>
  ({
    id,
    content,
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

describe("useCommentThread shared store", () => {
  it("preserves ActionError and recovers through loading -> ready on retry", async () => {
    let resolveSecond!: (value: CommentWithReplies[]) => void;
    let calls = 0;
    const list = mock((): Promise<CommentWithReplies[] | ActionError> => {
      calls += 1;
      if (calls === 1) return Promise.resolve({ error: "Server offline" });
      return new Promise((resolve) => {
        resolveSecond = resolve;
      });
    });
    const scopedBackend = {
      scopeKey: "project",
      list,
      create: mock(),
      update: mock(),
      remove: mock(),
    } as unknown as CommentBackend;

    const wrapper = ({ children }: { children: ReactNode }) => (
      <CommentBackendProvider backend={scopedBackend}>
        {children}
      </CommentBackendProvider>
    );

    const { result } = renderHook(() => useCommentThread(10), { wrapper });

    await waitFor(() => expect(result.current.status).toBe("error"));
    expect(result.current.error).toEqual({ error: "Server offline" });
    expect(result.current.loading).toBe(false);

    act(() => {
      result.current.reload();
    });
    expect(result.current.status).toBe("loading");
    expect(result.current.loading).toBe(true);
    expect(result.current.error).toBeNull();

    await act(async () => {
      resolveSecond([makeComment(1, 10, "Back online")]);
    });

    expect(result.current.status).toBe("ready");
    expect(result.current.loading).toBe(false);
    expect(result.current.error).toBeNull();
    expect(result.current.comments).toHaveLength(1);
    expect(result.current.commentMarks).toHaveLength(1);
  });

  it("shows loading skeletons without flashing empty text when switching audio versions", async () => {
    let resolveV2!: (value: CommentWithReplies[]) => void;
    const list = mock((_type: string, id: number) => {
      if (id === 10) return Promise.resolve([makeComment(1, 10, "v1 note")]);
      return new Promise<CommentWithReplies[]>((resolve) => {
        resolveV2 = resolve;
      });
    });
    const scopedBackend = {
      scopeKey: "project",
      list,
      create: mock(),
      update: mock(),
      remove: mock(),
    } as unknown as CommentBackend;

    function VersionHarness({ trackAudioId }: { trackAudioId: number }) {
      const thread = useCommentThread(trackAudioId);
      return (
        <AudioCommentSection
          trackAudioId={trackAudioId}
          assetId={LOADED_ASSET}
          comments={thread.error ?? thread.comments}
          loading={thread.loading}
          onRetry={thread.reload}
          onCommentsChange={thread.reload}
          registerScrollTarget={thread.registerScrollTarget}
        />
      );
    }

    const view = render(
      <PoliciesProvider policies={DEFAULT_POLICIES}>
        <CommentBackendProvider backend={scopedBackend}>
          <VersionHarness trackAudioId={10} />
        </CommentBackendProvider>
      </PoliciesProvider>
    );

    expect(await screen.findByText("v1 note")).toBeTruthy();

    view.rerender(
      <PoliciesProvider policies={DEFAULT_POLICIES}>
        <CommentBackendProvider backend={scopedBackend}>
          <VersionHarness trackAudioId={20} />
        </CommentBackendProvider>
      </PoliciesProvider>
    );

    expect(
      screen.getByRole("status", { name: "Loading comments" })
    ).toBeTruthy();
    expect(screen.queryByText("No comments yet.")).toBeNull();

    await act(async () => {
      resolveV2([makeComment(2, 20, "v2 note")]);
    });

    expect(await screen.findByText("v2 note")).toBeTruthy();
    expect(
      screen.queryByRole("status", { name: "Loading comments" })
    ).toBeNull();
  });

  it("synchronizes updates across two independent surfaces subscribed to the same audio version", async () => {
    let serverRows = [makeComment(1, 30, "Initial mix note", 10_000)];
    const list = mock(async () => serverRows);
    const scopedBackend = {
      scopeKey: "project",
      list,
      create: mock(),
      update: mock(),
      remove: mock(),
    } as unknown as CommentBackend;

    function DualSurfaces() {
      const trackSurface = useCommentThread(30);
      const nowPlayingSurface = useCommentThread(30);
      return (
        <div>
          <span data-testid="track-count">{trackSurface.comments.length}</span>
          <span data-testid="track-marks">
            {trackSurface.commentMarks.length}
          </span>
          <button type="button" onClick={nowPlayingSurface.reload}>
            Mutate in NowPlaying
          </button>
        </div>
      );
    }

    render(
      <CommentBackendProvider backend={scopedBackend}>
        <DualSurfaces />
      </CommentBackendProvider>
    );

    await waitFor(() =>
      expect(screen.getByTestId("track-count").textContent).toBe("1")
    );
    // Concurrent mount of both surfaces deduplicates to a single initial fetch.
    expect(list).toHaveBeenCalledTimes(1);

    serverRows = [
      ...serverRows,
      makeComment(2, 30, "Posted from NowPlaying", 45_000),
    ];
    fireEvent.click(
      screen.getByRole("button", { name: "Mutate in NowPlaying" })
    );

    await waitFor(() =>
      expect(screen.getByTestId("track-count").textContent).toBe("2")
    );
    expect(screen.getByTestId("track-marks").textContent).toBe("2");
  });
});
