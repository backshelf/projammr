import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import type { CommentBackend } from "./comment-backend";
import type { ComposeTime } from "./CommentCompose";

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
const { resetDrafts } = await import("./comment-drafts");
const { default: CommentCompose } = await import("./CommentCompose");

afterEach(() => {
  cleanup();
  resetDrafts();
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

  it("offers no time and no send button until somebody writes, on a target with no timeline", () => {
    render(
      <CommentBackendProvider backend={makeBackend()}>
        <CommentCompose entityType="collection" entityId={7} />
      </CommentBackendProvider>
    );
    const field = screen.getByRole("textbox", { name: "Write a comment" });
    expect(screen.queryByRole("button")).toBeNull();

    act(() => field.focus());
    expect(screen.getByRole("button", { name: "Comment" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /time/ })).toBeNull();
  });
});

function makeBackend(over: Partial<CommentBackend> = {}) {
  return {
    viewerId: "u1",
    canReply: true,
    create: mock(async () => ({ id: 1 })),
    update: mock(async () => ({})),
    remove: mock(async () => ({ deleted: true })),
    ...over,
  } as unknown as CommentBackend;
}

/** A player at some second of the version, or without it loaded. */
function makeTime(seconds: number | null, catches = true) {
  const player = { seconds };
  const time: ComposeTime = {
    now: () => (player.seconds === null ? null : player.seconds * 1000),
    catches,
    durationMs: 200_000,
  };
  return { player, time };
}

const field = () =>
  screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Write a comment" });
const type = (value: string) =>
  fireEvent.change(field(), { target: { value } });
const post = () =>
  act(async () => {
    fireEvent.keyDown(field(), { key: "Enter", ctrlKey: true });
  });

function renderCompose(
  time: ComposeTime,
  backend = makeBackend(),
  entityId = 42
) {
  const ui = (id: number) => (
    <CommentBackendProvider backend={backend}>
      <CommentCompose entityType="track_audio" entityId={id} time={time} />
    </CommentBackendProvider>
  );
  const view = render(ui(entityId));
  return { ...view, backend, show: (id: number) => view.rerender(ui(id)) };
}

describe("CommentCompose time", () => {
  it("takes the player's time as it opens and keeps it while the music plays on and words are typed", async () => {
    const { player, time } = makeTime(72);
    const { backend } = renderCompose(time);

    act(() => field().focus());
    expect(
      screen.getByRole("button", { name: "At 1:12. Change the time" })
    ).toBeTruthy();

    player.seconds = 108;
    type("Kick");
    type("Kick is late");
    await post();

    expect(backend.create).toHaveBeenCalledWith({
      targetType: "track_audio",
      targetId: 42,
      content: "Kick is late",
      positionMs: 72_000,
    });
  });

  it("takes the time afresh for the next comment written without leaving the field", async () => {
    const { player, time } = makeTime(72);
    const { backend } = renderCompose(time);
    act(() => field().focus());
    type("First");
    await post();

    player.seconds = 108;
    type("Second");
    player.seconds = 135;
    type("Second one");
    await post();

    expect(backend.create).toHaveBeenLastCalledWith(
      expect.objectContaining({ content: "Second one", positionMs: 108_000 })
    );
  });

  it("takes a typed time while the version is not loaded, and none when there is none", async () => {
    const { time } = makeTime(null);
    const { backend } = renderCompose(time);
    act(() => field().focus());
    type("Bridge drags");
    fireEvent.click(screen.getByRole("button", { name: "Add a time" }));
    const typed = screen.getByRole("textbox", {
      name: "Time, as minutes and seconds",
    });
    fireEvent.change(typed, { target: { value: "1:16" } });
    fireEvent.keyDown(typed, { key: "Enter" });
    await post();
    expect(backend.create).toHaveBeenCalledWith(
      expect.objectContaining({ content: "Bridge drags", positionMs: 76_000 })
    );

    type("Nice overall");
    await post();
    expect(backend.create).toHaveBeenLastCalledWith(
      expect.objectContaining({ content: "Nice overall", positionMs: null })
    );
  });

  it("leaves the time off once it is taken off, and never catches one where the viewer turned that off", async () => {
    const { time } = makeTime(72);
    const { backend, unmount } = renderCompose(time);
    act(() => field().focus());
    type("Whole mix is dark");
    fireEvent.click(screen.getByRole("button", { name: "Remove the time" }));
    type("Whole mix is a bit dark");
    await post();
    expect(backend.create).toHaveBeenCalledWith(
      expect.objectContaining({ positionMs: null })
    );
    unmount();

    const off = makeTime(72, false);
    const second = renderCompose(off.time);
    act(() => field().focus());
    type("Untimed");
    await post();
    expect(second.backend.create).toHaveBeenCalledWith(
      expect.objectContaining({ content: "Untimed", positionMs: null })
    );
  });
});

describe("CommentCompose draft", () => {
  it("is still there, with its time, after the panel closes and after another version was shown", () => {
    const { player, time } = makeTime(72);
    const { backend, unmount, show } = renderCompose(time);
    act(() => field().focus());
    type("Half a tho");

    player.seconds = 10;
    show(43);
    expect(field().value).toBe("");
    show(42);
    expect(field().value).toBe("Half a tho");

    unmount();
    renderCompose(time, backend);
    expect(field().value).toBe("Half a tho");
    expect(
      screen.getByRole("button", { name: "At 1:12. Change the time" })
    ).toBeTruthy();
  });

  it("stays, with its time, when posting fails", async () => {
    const { player, time } = makeTime(72);
    const backend = makeBackend({
      create: mock(async () => ({ error: "Network error" })),
    });
    renderCompose(time, backend);
    act(() => field().focus());
    type("Needs more air");
    await post();

    expect(toastError).toHaveBeenCalledWith("Network error");
    expect(field().value).toBe("Needs more air");
    player.seconds = 90;
    type("Needs more air at 10k");
    expect(
      screen.getByRole("button", { name: "At 1:12. Change the time" })
    ).toBeTruthy();
  });

  it("holds nothing once the composer is left empty", () => {
    const { time } = makeTime(72);
    renderCompose(time);
    act(() => field().focus());
    act(() => field().blur());
    expect(screen.queryByRole("button")).toBeNull();
  });
});
