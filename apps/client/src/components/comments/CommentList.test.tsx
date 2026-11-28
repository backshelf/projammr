import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { DEFAULT_POLICIES } from "@/lib/policies/policies";
import { PoliciesProvider } from "@/lib/policies/provider";
import type { CommentWithReplies } from "@workspace/api/api";
import type { CommentBackend } from "./comment-backend";

const toastError = mock();

mock.module("@/actions/comments", () => ({
  createComment: mock(),
  deleteComment: mock(),
  getCommentsForTarget: mock(),
  reopenComment: mock(),
  resolveComment: mock(),
  updateComment: mock(),
}));
mock.module("sonner", () => ({ toast: { error: toastError } }));

const { CommentBackendProvider } = await import("./comment-backend");
const { default: CommentList } = await import("./CommentList");

const author = { id: "u1", name: "Ada Lovelace" };

const row = (
  over: Partial<CommentWithReplies> & { id: number }
): CommentWithReplies =>
  ({
    content: `body ${over.id}`,
    targetType: "track_audio",
    targetId: 5,
    parentId: null,
    positionMs: null,
    createdAt: new Date().toISOString(),
    resolvedAt: null,
    resolvedBy: null,
    resolver: null,
    user: author,
    viewerCan: { amend: false, resolve: true },
    replies: [],
    ...over,
  }) as unknown as CommentWithReplies;

const reply = (over: Partial<CommentWithReplies> & { id: number }) =>
  row({
    parentId: 1,
    viewerCan: { amend: true, resolve: false },
    ...over,
  });

const resolver = { id: "u2", name: "Grace Hopper" };

const settled = (over: Partial<CommentWithReplies> = {}) =>
  row({
    id: 1,
    resolvedAt: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
    resolvedBy: resolver.id,
    resolver,
    ...over,
  } as Partial<CommentWithReplies> & { id: number });

const ok = { id: 1 };

const stubBackend = (over: Partial<CommentBackend> = {}) =>
  ({
    list: mock(),
    create: mock(),
    update: mock(),
    remove: mock(),
    resolve: mock(async () => ok),
    reopen: mock(async () => ok),
    ...over,
  }) as unknown as CommentBackend;

const renderList = (
  comments: CommentWithReplies[],
  backend: CommentBackend,
  onChange?: () => void
) =>
  render(
    <CommentBackendProvider backend={backend}>
      <CommentList comments={comments} onChange={onChange} />
    </CommentBackendProvider>
  );

beforeEach(() => toastError.mockClear());
afterEach(cleanup);

describe("CommentList resolve control", () => {
  it("offers Resolve only when viewerCan.resolve is true and the backend supports resolve", () => {
    const { unmount } = renderList([row({ id: 1 })], stubBackend());
    const button = screen.getByRole("button", { name: "Resolve" });
    expect(button.hasAttribute("aria-pressed")).toBe(false);
    unmount();

    const { unmount: unmountFalse } = renderList(
      [row({ id: 1, viewerCan: { amend: true, resolve: false } })],
      stubBackend()
    );
    expect(screen.queryByRole("button", { name: "Resolve" })).toBeNull();
    unmountFalse();

    renderList(
      [settled()],
      stubBackend({ resolve: undefined, reopen: undefined })
    );
    expect(screen.queryByRole("button", { name: /Resolve|Reopen/ })).toBeNull();
    expect(screen.getByText(/^Resolved · Grace Hopper · /)).toBeTruthy();
  });

  it("never offers the control on a reply", () => {
    renderList(
      [
        row({
          id: 1,
          replies: [
            reply({ id: 2, viewerCan: { amend: true, resolve: true } }),
          ],
        }),
      ],
      stubBackend({ viewerId: null })
    );

    expect(screen.getAllByRole("button", { name: "Resolve" })).toHaveLength(1);
  });

  it("calls resolve then refreshes when Resolve is clicked", async () => {
    const backend = stubBackend();
    const onChange = mock();
    renderList([row({ id: 1 })], backend, onChange);

    fireEvent.click(screen.getByRole("button", { name: "Resolve" }));

    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
    expect(backend.resolve).toHaveBeenCalledWith(1);
    expect(backend.reopen).not.toHaveBeenCalled();
  });

  it("calls reopen when Reopen is clicked", async () => {
    const backend = stubBackend();
    const onChange = mock();
    renderList([settled()], backend, onChange);

    fireEvent.click(screen.getByRole("button", { name: "Reopen" }));

    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
    expect(backend.reopen).toHaveBeenCalledWith(1);
    expect(backend.resolve).not.toHaveBeenCalled();
  });

  it("toasts the message and leaves the row as it was when the toggle fails", async () => {
    const backend = stubBackend({
      resolve: mock(async () => ({ error: "Nope" })),
    });
    const onChange = mock();
    renderList([row({ id: 1 })], backend, onChange);

    fireEvent.click(screen.getByRole("button", { name: "Resolve" }));

    await waitFor(() => expect(toastError).toHaveBeenCalledWith("Nope"));
    expect(onChange).not.toHaveBeenCalled();
    const button = screen.getByRole("button", { name: "Resolve" });
    expect(button.hasAttribute("disabled")).toBe(false);
    expect(screen.queryByText(/^Resolved/)).toBeNull();
  });
});

describe("CommentList delete", () => {
  const amendable = () =>
    row({ id: 1, viewerCan: { amend: true, resolve: false } } as never);
  const deleted = async () => ({ deleted: true });

  it("asks first, cancels without deleting, and deletes once confirmed", async () => {
    const backend = stubBackend({ remove: mock(deleted) });
    const onChange = mock();
    const { unmount } = renderList([amendable()], backend, onChange);

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    const cancelDialog = await screen.findByRole("alertdialog");
    expect(within(cancelDialog).getByText("Delete this comment?")).toBeTruthy();
    fireEvent.click(
      within(cancelDialog).getByRole("button", { name: "Cancel" })
    );
    expect(backend.remove).not.toHaveBeenCalled();
    unmount();

    renderList([amendable()], backend, onChange);
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    const confirm = await screen.findByRole("alertdialog");
    await act(async () => {
      fireEvent.click(within(confirm).getByRole("button", { name: "Delete" }));
    });

    expect(backend.remove).toHaveBeenCalledWith(1);
    expect(onChange).toHaveBeenCalled();
  });

  it("deletes at once, unasked, when comment confirms are off", async () => {
    const backend = stubBackend({ remove: mock(deleted) });
    render(
      <PoliciesProvider
        policies={{
          ...DEFAULT_POLICIES,
          feedback: {
            ...DEFAULT_POLICIES.feedback,
            confirmDeletes: {
              ...DEFAULT_POLICIES.feedback.confirmDeletes,
              comment: false,
            },
          },
        }}
      >
        <CommentBackendProvider backend={backend}>
          <CommentList comments={[amendable()]} />
        </CommentBackendProvider>
      </PoliciesProvider>
    );

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    });

    expect(backend.remove).toHaveBeenCalledWith(1);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
});
