import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import type { CommentBackend } from "./comment-backend";

mock.module("@/actions/comments", () => ({
  getCommentsForTarget: mock(),
  createComment: mock(),
  updateComment: mock(),
  deleteComment: mock(),
  resolveComment: mock(),
  reopenComment: mock(),
}));

const toastError = mock();
mock.module("sonner", () => ({
  toast: { error: toastError, success: mock() },
}));

const { CommentBackendProvider } = await import("./comment-backend");
const { default: CommentCompose } = await import("./CommentCompose");

afterEach(() => {
  cleanup();
  toastError.mockClear();
});

describe("CommentCompose double-submit guard", () => {
  it("ignores repeated Cmd/Ctrl+Enter and clicks while a create request is in flight", async () => {
    let resolveCreate!: (value: unknown) => void;
    const createMock = mock(
      () =>
        new Promise((resolve) => {
          resolveCreate = resolve;
        })
    );
    const backend = {
      viewerId: "u1",
      canReply: true,
      create: createMock,
      update: mock(async () => ({})),
      remove: mock(async () => ({ deleted: true })),
    } as unknown as CommentBackend;
    const onPosted = mock();

    render(
      <CommentBackendProvider backend={backend}>
        <CommentCompose entityType="track" entityId={7} onPosted={onPosted} />
      </CommentBackendProvider>
    );

    const textarea = screen.getByPlaceholderText("Write a comment…");
    fireEvent.change(textarea, { target: { value: "Great bass tone" } });

    fireEvent.keyDown(textarea, { key: "Enter", ctrlKey: true });
    fireEvent.keyDown(textarea, { key: "Enter", ctrlKey: true });
    fireEvent.click(screen.getByRole("button", { name: /Posting|Comment/ }));

    expect(createMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveCreate({ id: 101 });
    });

    expect(onPosted).toHaveBeenCalledTimes(1);
  });

  it("exposes programmatic label on textarea and aria-pressed on the playhead-pin toggle", () => {
    const backend = {
      viewerId: "u1",
      canReply: true,
      create: mock(async () => ({ id: 1 })),
      update: mock(async () => ({})),
      remove: mock(async () => ({ deleted: true })),
    } as unknown as CommentBackend;

    const { rerender } = render(
      <CommentBackendProvider backend={backend}>
        <CommentCompose
          entityType="track_audio"
          entityId={7}
          positionMs={null}
          onTogglePinned={mock()}
        />
      </CommentBackendProvider>
    );

    expect(
      screen.getByRole("textbox", { name: "Write a comment" })
    ).toBeTruthy();

    const unpinnedButton = screen.getByRole("button", {
      name: "General comment",
      pressed: false,
    });
    expect(
      unpinnedButton.querySelector("svg")?.getAttribute("aria-hidden")
    ).toBe("true");

    rerender(
      <CommentBackendProvider backend={backend}>
        <CommentCompose
          entityType="track_audio"
          entityId={7}
          positionMs={12_000}
          onTogglePinned={mock()}
        />
      </CommentBackendProvider>
    );

    const pinnedButton = screen.getByRole("button", {
      name: /At 0:12/,
      pressed: true,
    });
    expect(pinnedButton.querySelector("svg")?.getAttribute("aria-hidden")).toBe(
      "true"
    );
  });
});
