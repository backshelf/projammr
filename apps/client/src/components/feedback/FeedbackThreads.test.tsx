import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import type { CommentBackend } from "@/components/comments/comment-backend";
import type { FeedbackThread } from "@workspace/api/api";

mock.module("@/actions/comments", () => ({
  createComment: mock(),
  deleteComment: mock(),
  getCommentsForTarget: mock(),
  reopenComment: mock(),
  resolveComment: mock(),
  updateComment: mock(),
}));
const toastError = mock();
mock.module("sonner", () => ({ toast: { error: toastError } }));

const { CommentBackendProvider } =
  await import("@/components/comments/comment-backend");
const { FeedbackThreads } = await import("./FeedbackThreads");

afterEach(cleanup);

const thread = (
  over: Partial<FeedbackThread> & { id: number }
): FeedbackThread =>
  ({
    targetType: "track_audio",
    targetId: 20,
    content: `body ${over.id}`,
    createdAt: "2026-10-01T10:00:00.000Z",
    lastCommentAt: "2026-10-01T10:00:00.000Z",
    positionMs: 74_000,
    resolvedAt: null,
    fromGuest: false,
    via: null,
    user: { id: "u1", name: "Ada", image: null },
    about: { type: "track", id: 7, name: "Low Tide" },
    version: 3,
    replyCount: 0,
    unreadCount: 0,
    firstUnreadId: null,
    mentionsViewer: false,
    ...over,
  }) as unknown as FeedbackThread;

const resolve = mock(async (): Promise<unknown> => ({ id: 1 }));
const show = (threads: FeedbackThread[], canResolve = true) =>
  render(
    <CommentBackendProvider
      backend={{ resolve, list: mock() } as unknown as CommentBackend}
    >
      <FeedbackThreads
        projectId={5}
        threads={threads}
        canResolve={canResolve}
      />
    </CommentBackendProvider>
  );
const hrefOf = (name: string) =>
  screen.getByRole("link", { name }).getAttribute("href");

describe("FeedbackThreads", () => {
  it("leads each thread to its version, moment and first unread comment", () => {
    show([
      thread({ id: 1 }),
      thread({ id: 2, replyCount: 3, unreadCount: 2, firstUnreadId: 9 }),
      thread({ id: 3, targetType: "track", version: null, positionMs: null }),
      thread({
        id: 4,
        targetType: "collection",
        version: null,
        positionMs: null,
        about: { type: "collection", id: 2, name: "EP" },
      }),
    ]);

    expect(hrefOf("body 1")).toBe(
      "/project/5/track/7?version=3&t=74&comment=1"
    );
    expect(hrefOf("body 2")).toBe(
      "/project/5/track/7?version=3&t=74&comment=9"
    );
    expect(hrefOf("body 3")).toBe("/project/5/track/7?songComment=3");
    expect(hrefOf("body 4")).toBe("/project/5/collection/2?comment=4");

    const track = screen.getByRole("region", { name: "Low Tide" });
    expect(within(track).getAllByRole("listitem")).toHaveLength(3);
    expect(within(track).getByText("3 replies")).toBeTruthy();
    expect(within(track).getByText("2 unread comments")).toBeTruthy();
    expect(screen.getByRole("region", { name: "EP" })).toBeTruthy();
  });

  it("marks a guest, whatever they call themselves", () => {
    show([
      thread({
        id: 1,
        fromGuest: true,
        user: { id: "g", name: "Ada", image: null } as FeedbackThread["user"],
      }),
    ]);
    expect(screen.getByText("Guest")).toBeTruthy();
  });

  it("resolves for whoever may, and says when it could not", async () => {
    const { unmount } = show([thread({ id: 1 })], false);
    expect(screen.queryByRole("button", { name: "Resolve" })).toBeNull();
    unmount();

    resolve.mockImplementationOnce(async () => ({ error: "Gone already" }));
    show([thread({ id: 1 })]);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Resolve" }));
    });
    expect(resolve).toHaveBeenCalledWith(1);
    expect(toastError).toHaveBeenCalledWith("Gone already");
  });
});
