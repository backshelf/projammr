import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { useState } from "react";
import type { PlayerStore } from "@/components/music-player/player-store";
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

const { PlayerStoreContext } =
  await import("@/components/music-player/player-hooks");
const { CommentBackendProvider } = await import("./comment-backend");
const { default: CommentCompose } = await import("./CommentCompose");

afterEach(() => {
  cleanup();
  toastError.mockClear();
});

function makeProgressStore(initialSeconds: number) {
  let seconds = initialSeconds;
  const listeners = new Set<(s: number) => void>();
  const store = {
    getProgress: () => seconds,
    subscribeProgress: (fn: (s: number) => void) => {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
  } as unknown as PlayerStore;

  return {
    store,
    setProgress(next: number) {
      seconds = next;
      for (const fn of listeners) fn(next);
    },
  };
}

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

describe("CommentCompose playhead capture and inline re-stamp", () => {
  it("re-captures playhead on first keystroke after a focused Ctrl+Enter submit without overwriting mid-draft", async () => {
    const progress = makeProgressStore(72); // 1:12
    const createMock = mock(async () => ({ id: 201 }));
    const backend = {
      viewerId: "u1",
      canReply: true,
      create: createMock,
      update: mock(async () => ({})),
      remove: mock(async () => ({ deleted: true })),
    } as unknown as CommentBackend;

    function Harness() {
      const [pinned, setPinned] = useState(true);
      const [posMs, setPosMs] = useState(
        Math.round(progress.store.getProgress() * 1000)
      );
      const capture = () =>
        setPosMs(Math.round(progress.store.getProgress() * 1000));
      return (
        <PlayerStoreContext value={progress.store}>
          <CommentBackendProvider backend={backend}>
            <CommentCompose
              entityType="track_audio"
              entityId={42}
              positionMs={pinned ? posMs : null}
              onTogglePinned={() => {
                if (!pinned) capture();
                setPinned((v) => !v);
              }}
              onComposeStart={pinned ? capture : undefined}
              onStampNow={() => {
                capture();
                setPinned(true);
              }}
            />
          </CommentBackendProvider>
        </PlayerStoreContext>
      );
    }

    render(<Harness />);

    const textarea = screen.getByPlaceholderText("Write a comment…");
    textarea.focus();
    fireEvent.focus(textarea);
    fireEvent.change(textarea, { target: { value: "First note" } });

    await act(async () => {
      fireEvent.keyDown(textarea, { key: "Enter", ctrlKey: true });
    });

    expect(createMock).toHaveBeenCalledWith({
      targetType: "track_audio",
      targetId: 42,
      content: "First note",
      positionMs: 72_000,
    });
    expect(document.activeElement).toBe(textarea);

    // Playhead advances while focus stays inside the textarea.
    progress.setProgress(108); // 1:48
    expect(screen.getByRole("button", { name: "Stamp 1:48" })).toBeTruthy();

    // First keystroke of the next note captures 1:48.
    fireEvent.change(textarea, { target: { value: "P" } });
    expect(screen.getByRole("button", { name: "At 1:48" })).toBeTruthy();

    // Playhead advances further; subsequent typing keeps 1:48 frozen.
    progress.setProgress(135); // 2:15
    fireEvent.change(textarea, { target: { value: "Pull the sub bass back" } });
    expect(screen.getByRole("button", { name: "At 1:48" })).toBeTruthy();

    await act(async () => {
      fireEvent.keyDown(textarea, { key: "Enter", ctrlKey: true });
    });

    expect(createMock).toHaveBeenLastCalledWith({
      targetType: "track_audio",
      targetId: 42,
      content: "Pull the sub bass back",
      positionMs: 108_000,
    });
  });

  it("updates live readout without re-rendering, re-stamps on click while keeping focus, and re-pins from general comment", () => {
    const progress = makeProgressStore(72); // 1:12
    const backend = {
      viewerId: "u1",
      canReply: true,
      create: mock(async () => ({ id: 301 })),
      update: mock(async () => ({})),
      remove: mock(async () => ({ deleted: true })),
    } as unknown as CommentBackend;

    let renders = 0;

    function Harness() {
      renders += 1;
      const [pinned, setPinned] = useState(true);
      const [posMs, setPosMs] = useState(72_000);
      const capture = () =>
        setPosMs(Math.round(progress.store.getProgress() * 1000));
      return (
        <PlayerStoreContext value={progress.store}>
          <CommentBackendProvider backend={backend}>
            <CommentCompose
              entityType="track_audio"
              entityId={42}
              positionMs={pinned ? posMs : null}
              onTogglePinned={() => {
                if (!pinned) capture();
                setPinned((v) => !v);
              }}
              onComposeStart={pinned ? capture : undefined}
              onStampNow={() => {
                capture();
                setPinned(true);
              }}
            />
          </CommentBackendProvider>
        </PlayerStoreContext>
      );
    }

    render(<Harness />);

    const textarea = screen.getByPlaceholderText(
      "Write a comment…"
    ) as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "Draft note" } });

    const rendersBeforeFrames = renders;
    progress.setProgress(108); // 1:48
    progress.setProgress(109); // 1:49
    expect(renders).toBe(rendersBeforeFrames);

    const restampBtn = screen.getByRole("button", { name: "Stamp 1:49" });
    fireEvent.click(restampBtn);

    expect(screen.getByRole("button", { name: "At 1:49" })).toBeTruthy();
    expect(textarea.value).toBe("Draft note");
    expect(document.activeElement).toBe(textarea);

    // Unpin to general comment, then re-pin with one click via inline re-stamp.
    fireEvent.click(screen.getByRole("button", { name: "At 1:49" }));
    expect(
      screen.getByRole("button", { name: "General comment" })
    ).toBeTruthy();

    progress.setProgress(125); // 2:05
    fireEvent.click(screen.getByRole("button", { name: "Stamp 2:05" }));
    expect(screen.getByRole("button", { name: "At 2:05" })).toBeTruthy();
    expect(document.activeElement).toBe(textarea);
  });

  it("preserves draft and does not re-capture on further typing after a failed submission", async () => {
    const createMock = mock(async () => ({ error: "Network error" }));
    const onComposeStart = mock();
    const backend = {
      viewerId: "u1",
      canReply: true,
      create: createMock,
      update: mock(async () => ({})),
      remove: mock(async () => ({ deleted: true })),
    } as unknown as CommentBackend;

    render(
      <CommentBackendProvider backend={backend}>
        <CommentCompose
          entityType="track_audio"
          entityId={42}
          positionMs={72_000}
          onComposeStart={onComposeStart}
        />
      </CommentBackendProvider>
    );

    const textarea = screen.getByPlaceholderText(
      "Write a comment…"
    ) as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "Needs more air" } });
    expect(onComposeStart).toHaveBeenCalledTimes(1);

    await act(async () => {
      fireEvent.keyDown(textarea, { key: "Enter", ctrlKey: true });
    });

    expect(toastError).toHaveBeenCalledWith("Network error");
    expect(textarea.value).toBe("Needs more air");

    fireEvent.change(textarea, { target: { value: "Needs more air at 10k" } });
    expect(onComposeStart).toHaveBeenCalledTimes(1);
  });
});
