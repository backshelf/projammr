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
const { resetDrafts } = await import("./comment-drafts");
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
  } as unknown as Partial<CommentWithReplies> & { id: number });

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
afterEach(() => {
  cleanup();
  resetDrafts();
});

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
    // The optimistic row reverts when the transition ends, after the toast.
    const button = await screen.findByRole("button", { name: "Resolve" });
    expect(onChange).not.toHaveBeenCalled();
    await waitFor(() => expect(button.hasAttribute("disabled")).toBe(false));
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

  it("toasts the error and skips onChange when delete fails", async () => {
    const backend = stubBackend({
      remove: mock(async () => ({ error: "Delete denied" })),
    });
    const onChange = mock();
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
          <CommentList comments={[amendable()]} onChange={onChange} />
        </CommentBackendProvider>
      </PoliciesProvider>
    );

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    });

    expect(toastError).toHaveBeenCalledWith("Delete denied");
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe("CommentList replies, editing, and deep-link registration", () => {
  it("registers reply nodes through registerItem for deep-link scrolling", () => {
    const registered = new Map<number, HTMLDivElement | null>();
    const parent = row({
      id: 10,
      replies: [
        {
          ...row({ id: 20, content: "Reply body" }),
          parentId: 10,
        },
      ],
    } as never);

    render(
      <PoliciesProvider policies={DEFAULT_POLICIES}>
        <CommentBackendProvider backend={stubBackend()}>
          <CommentList
            comments={[parent]}
            registerItem={(id, node) => {
              registered.set(id, node);
            }}
          />
        </CommentBackendProvider>
      </PoliciesProvider>
    );

    expect(registered.get(10)).toBeTruthy();
    expect(registered.get(20)).toBeTruthy();
  });

  it("toasts edit errors without refreshing and resets edit content from latest comment prop", async () => {
    const backend = stubBackend({
      update: mock(async () => ({ error: "Edit failed" })),
    });
    const onChange = mock();
    const initial = row({
      id: 1,
      content: "Original body",
      viewerCan: { amend: true, resolve: false },
    } as never);

    const view = render(
      <PoliciesProvider policies={DEFAULT_POLICIES}>
        <CommentBackendProvider backend={backend}>
          <CommentList comments={[initial]} onChange={onChange} />
        </CommentBackendProvider>
      </PoliciesProvider>
    );

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const editor = screen.getByRole("textbox") as HTMLTextAreaElement;
    fireEvent.change(editor, { target: { value: "Stale unsaved draft" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(toastError).toHaveBeenCalledWith("Edit failed"));
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Save" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    // Server updates the comment content; re-opening Edit must show the latest content.
    const updated = row({
      id: 1,
      content: "Server updated body",
      viewerCan: { amend: true, resolve: false },
    } as never);
    view.rerender(
      <PoliciesProvider policies={DEFAULT_POLICIES}>
        <CommentBackendProvider backend={backend}>
          <CommentList comments={[updated]} onChange={onChange} />
        </CommentBackendProvider>
      </PoliciesProvider>
    );

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe(
      "Server updated body"
    );
  });

  it("gives a comment's actions touch-sized targets both ways", () => {
    renderList([row({ id: 1 })], stubBackend({}), mock());
    const actions = screen.getByRole("button", {
      name: "Reply",
    }).parentElement!;
    expect(actions.className).toContain("[&_button]:coarse:min-h-11");
    expect(actions.className).toContain("[&_button]:coarse:min-w-11");
  });

  it("prevents duplicate reply submissions while a reply request is in flight", async () => {
    let resolveCreate!: (value: unknown) => void;
    const createMock = mock(
      () =>
        new Promise((resolve) => {
          resolveCreate = resolve;
        })
    );
    const backend = stubBackend({
      create: createMock as never,
    });
    const onChange = mock();
    renderList([row({ id: 1 })], backend, onChange);

    fireEvent.click(screen.getByRole("button", { name: "Reply" }));
    const textbox = screen.getByPlaceholderText(/Write a reply/);
    fireEvent.change(textbox, { target: { value: "Nice snare" } });

    const submitButtons = screen.getAllByRole("button", { name: "Reply" });
    const submitBtn = submitButtons[submitButtons.length - 1]!;
    fireEvent.click(submitBtn);
    fireEvent.click(submitBtn);
    fireEvent.keyDown(textbox, { key: "Enter", ctrlKey: true });

    expect(createMock).toHaveBeenCalledTimes(1);
    expect(submitBtn.hasAttribute("disabled")).toBe(true);

    await act(async () => {
      resolveCreate({ id: 99 });
    });

    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("exposes programmatic labels on inline edit and reply textareas", () => {
    renderList(
      [
        row({
          id: 1,
          viewerCan: { amend: true, resolve: true },
          replies: [reply({ id: 2 })],
        }),
      ],
      stubBackend()
    );

    const editButtons = screen.getAllByRole("button", { name: "Edit" });
    fireEvent.click(editButtons[0]!);
    expect(screen.getByRole("textbox", { name: "Edit comment" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    fireEvent.click(screen.getAllByRole("button", { name: "Edit" })[1]!);
    expect(screen.getByRole("textbox", { name: "Edit reply" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    fireEvent.click(screen.getByRole("button", { name: "Reply" }));
    expect(screen.getByRole("textbox", { name: "Write a reply" })).toBeTruthy();
  });
});

describe("CommentList loading and error states", () => {
  it("renders loading skeletons without flashing empty text while loading", () => {
    render(
      <CommentBackendProvider backend={stubBackend()}>
        <CommentList comments={[]} loading />
      </CommentBackendProvider>
    );

    expect(
      screen.getByRole("status", { name: "Loading comments" })
    ).toBeTruthy();
    expect(screen.queryByText("No comments yet.")).toBeNull();
  });

  it("renders a structured error banner and invokes onRetry when Retry is clicked", () => {
    const onRetry = mock();
    render(
      <CommentBackendProvider backend={stubBackend()}>
        <CommentList
          comments={{ error: "Request timed out" }}
          errorLabel="Failed to load v2 mix notes"
          onRetry={onRetry}
        />
      </CommentBackendProvider>
    );

    const alert = screen.getByRole("alert");
    expect(within(alert).getByText("Failed to load v2 mix notes")).toBeTruthy();
    expect(within(alert).getByText("Request timed out")).toBeTruthy();
    expect(screen.queryByText("No comments yet.")).toBeNull();

    fireEvent.click(within(alert).getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});

describe("CommentList optimistic transitions and rollback", () => {
  const noConfirmPolicies = {
    ...DEFAULT_POLICIES,
    feedback: {
      ...DEFAULT_POLICIES.feedback,
      confirmDeletes: {
        ...DEFAULT_POLICIES.feedback.confirmDeletes,
        comment: false,
      },
    },
  };

  it("updates resolve and reopen immediately before the backend settles and reverts on ActionError", async () => {
    let resolveToggle!: (value: unknown) => void;
    const backend = stubBackend({
      resolve: mock(
        () =>
          new Promise((resolve) => {
            resolveToggle = resolve;
          })
      ) as never,
      reopen: mock(
        () =>
          new Promise((resolve) => {
            resolveToggle = resolve;
          })
      ) as never,
    });
    const onChange = mock();
    const { unmount } = renderList([row({ id: 1 })], backend, onChange);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Resolve" }));
    });
    expect(screen.getByText(/^Resolved · /)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reopen" })).toBeTruthy();

    await act(async () => {
      resolveToggle({ error: "Resolve failed" });
    });
    expect(toastError).toHaveBeenCalledWith("Resolve failed");
    expect(screen.queryByText(/^Resolved/)).toBeNull();
    expect(screen.getByRole("button", { name: "Resolve" })).toBeTruthy();
    unmount();

    renderList([settled()], backend, onChange);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Reopen" }));
    });
    expect(screen.queryByText(/^Resolved/)).toBeNull();
    expect(screen.getByRole("button", { name: "Resolve" })).toBeTruthy();

    await act(async () => {
      resolveToggle({ error: "Reopen failed" });
    });
    expect(toastError).toHaveBeenCalledWith("Reopen failed");
    expect(screen.getByText(/^Resolved · Grace Hopper · /)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reopen" })).toBeTruthy();
  });

  it("renders edited text optimistically before update settles and reverts on ActionError", async () => {
    let resolveUpdate!: (value: unknown) => void;
    const backend = stubBackend({
      update: mock(
        () =>
          new Promise((resolve) => {
            resolveUpdate = resolve;
          })
      ) as never,
    });
    const onChange = mock();
    renderList(
      [
        row({
          id: 1,
          content: "Original body",
          viewerCan: { amend: true, resolve: false },
        }),
      ],
      backend,
      onChange
    );

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Edit comment" }), {
      target: { value: "Updated body" },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });

    // Edited content is visible before the server resolves.
    expect(screen.getByText("Updated body")).toBeTruthy();
    expect(screen.queryByText("Original body")).toBeNull();

    await act(async () => {
      resolveUpdate({ error: "Save rejected" });
    });

    expect(toastError).toHaveBeenCalledWith("Save rejected");
    expect(onChange).not.toHaveBeenCalled();
    // Re-opens edit box with user's draft; cancelling shows original text.
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByText("Original body")).toBeTruthy();
  });

  it("removes a deleted comment optimistically before remove settles and restores on ActionError", async () => {
    let resolveRemove!: (value: unknown) => void;
    const backend = stubBackend({
      remove: mock(
        () =>
          new Promise((resolve) => {
            resolveRemove = resolve;
          })
      ) as never,
    });
    const onChange = mock();
    render(
      <PoliciesProvider policies={noConfirmPolicies}>
        <CommentBackendProvider backend={backend}>
          <CommentList
            comments={[
              row({
                id: 1,
                content: "Ephemeral comment",
                viewerCan: { amend: true, resolve: false },
              }),
            ]}
            onChange={onChange}
          />
        </CommentBackendProvider>
      </PoliciesProvider>
    );

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    });
    expect(screen.queryByText("Ephemeral comment")).toBeNull();

    await act(async () => {
      resolveRemove({ error: "Delete rejected" });
    });
    expect(toastError).toHaveBeenCalledWith("Delete rejected");
    expect(screen.getByText("Ephemeral comment")).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("appends a pending reply optimistically before create settles and removes it on ActionError", async () => {
    let resolveCreate!: (value: unknown) => void;
    const backend = stubBackend({
      create: mock(
        () =>
          new Promise((resolve) => {
            resolveCreate = resolve;
          })
      ) as never,
    });
    const onChange = mock();
    renderList([row({ id: 1 })], backend, onChange);

    fireEvent.click(screen.getByRole("button", { name: "Reply" }));
    fireEvent.change(screen.getByPlaceholderText(/Write a reply/), {
      target: { value: "Optimistic reply" },
    });
    const submitButtons = screen.getAllByRole("button", { name: "Reply" });
    await act(async () => {
      fireEvent.click(submitButtons[submitButtons.length - 1]!);
    });

    expect(
      screen.getByText("Optimistic reply", { selector: "p" })
    ).toBeTruthy();

    await act(async () => {
      resolveCreate({ error: "Reply failed" });
    });

    expect(toastError).toHaveBeenCalledWith("Reply failed");
    expect(
      screen.queryByText("Optimistic reply", { selector: "p" })
    ).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });

  const offline = () =>
    mock(async () => {
      throw new Error("Network offline");
    }) as never;

  it("toasts a rejected resolve or reopen and keeps the thread on screen", async () => {
    const backend = stubBackend({ resolve: offline(), reopen: offline() });
    const { unmount } = renderList([row({ id: 1 })], backend);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Resolve" }));
    });
    expect(toastError).toHaveBeenCalledWith("Failed to resolve comment");
    expect(
      screen.getByRole("button", { name: "Resolve" }).hasAttribute("disabled")
    ).toBe(false);
    unmount();

    renderList([settled()], backend);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Reopen" }));
    });
    expect(toastError).toHaveBeenCalledWith("Failed to reopen comment");
    expect(screen.getByText("body 1")).toBeTruthy();
  });

  it("toasts a rejected save and hands the edited draft back", async () => {
    renderList(
      [row({ id: 1, viewerCan: { amend: true, resolve: false } })],
      stubBackend({ update: offline() })
    );
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Edit comment" }), {
      target: { value: "Long rewrite" },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });

    expect(toastError).toHaveBeenCalledWith("Failed to save comment");
    expect(
      (
        screen.getByRole("textbox", {
          name: "Edit comment",
        }) as HTMLTextAreaElement
      ).value
    ).toBe("Long rewrite");
  });

  it("toasts a rejected delete and brings the comment back", async () => {
    render(
      <PoliciesProvider policies={noConfirmPolicies}>
        <CommentBackendProvider backend={stubBackend({ remove: offline() })}>
          <CommentList
            comments={[
              row({ id: 1, viewerCan: { amend: true, resolve: false } }),
            ]}
          />
        </CommentBackendProvider>
      </PoliciesProvider>
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    });

    expect(toastError).toHaveBeenCalledWith("Failed to delete comment");
    expect(screen.getByText("body 1")).toBeTruthy();
  });

  it("toasts a rejected reply and keeps the typed draft", async () => {
    renderList([row({ id: 1 })], stubBackend({ create: offline() }));
    fireEvent.click(screen.getByRole("button", { name: "Reply" }));
    fireEvent.change(screen.getByPlaceholderText(/Write a reply/), {
      target: { value: "Thoughtful reply" },
    });
    await act(async () => {
      fireEvent.click(screen.getAllByRole("button", { name: "Reply" }).at(-1)!);
    });

    expect(toastError).toHaveBeenCalledWith("Failed to post reply");
    expect(
      (screen.getByPlaceholderText(/Write a reply/) as HTMLTextAreaElement)
        .value
    ).toBe("Thoughtful reply");
  });
});

describe("CommentList authors", () => {
  it("marks a guest outside the name they chose, with the link they came through", () => {
    renderList(
      [
        row({
          id: 1,
          fromGuest: true,
          via: "For the label",
          user: { id: "g1", name: "Ada Lovelace" },
          replies: [reply({ id: 2, fromGuest: false })],
        } as unknown as Partial<CommentWithReplies> & { id: number }),
      ],
      stubBackend()
    );

    const names = screen.getAllByText("Ada Lovelace");
    expect(names).toHaveLength(2);
    // The name stands alone in its own bidi-isolated element, so it can
    // neither carry the tag nor push it away.
    expect(names[0]!.tagName).toBe("BDI");
    expect(screen.getAllByText("Guest")).toHaveLength(1);
    expect(names[0]!.contains(screen.getByText("Guest"))).toBe(false);
    expect(screen.getByText("For the label")).toBeTruthy();
  });

  it("prints the members a comment names in ink, and markup in it as text", () => {
    renderList(
      [
        row({
          id: 1,
          content: "@Grace Hopper look, not @Nobody <b>here</b>",
          mentions: [{ id: "u2", name: "Grace Hopper" }],
        } as unknown as Partial<CommentWithReplies> & { id: number }),
      ],
      stubBackend()
    );
    expect(screen.getByText("@Grace Hopper")).toBeTruthy();
    expect(screen.getByText(/not @Nobody <b>here<\/b>/)).toBeTruthy();
  });
});

describe("CommentList unread", () => {
  let show: (() => void)[] = [];
  const original = globalThis.IntersectionObserver;

  beforeEach(() => {
    show = [];
    globalThis.IntersectionObserver = class {
      constructor(callback: IntersectionObserverCallback) {
        show.push(() =>
          callback(
            [
              {
                isIntersecting: true,
                intersectionRatio: 1,
                intersectionRect: { height: 40 },
              } as IntersectionObserverEntry,
            ],
            this as unknown as IntersectionObserver
          )
        );
      }
      observe() {}
      disconnect() {}
    } as unknown as typeof IntersectionObserver;
  });
  afterEach(() => {
    globalThis.IntersectionObserver = original;
  });

  it("marks an unread comment new, records it once seen, and keeps the mark while it is up", () => {
    const markRead = mock();
    const backend = stubBackend({ markRead });
    const unread = row({
      id: 71,
      projectId: 3,
      unread: true,
      updatedAt: "2026-10-01T10:00:00.000Z",
    } as unknown as Partial<CommentWithReplies> & { id: number });
    const { unmount } = renderList([unread, row({ id: 72 })], backend);

    expect(screen.getAllByText("New")).toHaveLength(1);
    expect(markRead).not.toHaveBeenCalled();
    act(() => show.forEach((seen) => seen()));
    expect(markRead).toHaveBeenCalledTimes(1);
    expect(markRead).toHaveBeenCalledWith(3, [71]);
    expect(screen.getByText("New")).toBeTruthy();

    // Back from the client's own copy, which still says unread.
    unmount();
    renderList([unread], backend);
    expect(screen.queryByText("New")).toBeNull();
  });

  it("marks nothing on a surface that keeps no unread state", () => {
    renderList(
      [
        row({
          id: 73,
          unread: true,
        } as unknown as Partial<CommentWithReplies> & {
          id: number;
        }),
      ],
      stubBackend()
    );
    expect(screen.queryByText("New")).toBeNull();
  });
});

describe("CommentList drafts", () => {
  it("keeps a half-written reply open when the list comes back", () => {
    const backend = stubBackend();
    const { unmount } = renderList([row({ id: 81 })], backend);
    fireEvent.click(screen.getByRole("button", { name: "Reply" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Write a reply" }), {
      target: { value: "Agreed, but" },
    });
    unmount();

    renderList([row({ id: 81 })], backend);
    expect(
      screen.getByRole<HTMLTextAreaElement>("textbox", {
        name: "Write a reply",
      }).value
    ).toBe("Agreed, but");
  });
});

describe("CommentList links", () => {
  it("brings the linked comment into view and marks it, once", async () => {
    const scrolled: string[] = [];
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this.textContent ?? "");
    };
    try {
      const list = () => (
        <CommentBackendProvider backend={stubBackend()}>
          <CommentList
            comments={[row({ id: 1 }), row({ id: 2 })]}
            linkedId={2}
          />
        </CommentBackendProvider>
      );
      const { rerender } = render(list());
      await waitFor(() => expect(scrolled).toHaveLength(1));
      expect(scrolled[0]).toContain("body 2");
      const current = document.querySelectorAll('[aria-current="true"]');
      expect(current).toHaveLength(1);
      expect(current[0]!.textContent).toContain("body 2");

      rerender(list());
      await act(async () => {
        await new Promise((resolve) => requestAnimationFrame(resolve));
      });
      expect(scrolled).toHaveLength(1);
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });
});
