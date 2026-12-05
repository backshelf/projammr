import type { TableActionResult } from "@/components/tables/generic-table-types";
import { beforeEach, describe, expect, it, mock } from "bun:test";

type ToastOptions = {
  id?: string;
  duration?: number;
  action?: { label: string; onClick: () => void };
  onDismiss?: () => void;
  onAutoClose?: () => void;
};
const toastSuccess = mock<(message: string, options?: ToastOptions) => void>();
const toastError = mock<(message: string) => void>();
const toastDismiss = mock<(id: string) => void>();
mock.module("sonner", () => ({
  toast: { success: toastSuccess, error: toastError, dismiss: toastDismiss },
}));

const { hasUndo, subscribeUndo, toastActionResult, undoLast } =
  await import("@/lib/action-toast");

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const UNDO_WINDOW_MS = 9000;

const undoing = (message: string) =>
  mock(async (): Promise<TableActionResult> => ({ ok: true, message }));

function autoCloseAll() {
  for (const call of [...toastSuccess.mock.calls]) {
    call[1]?.onAutoClose?.();
  }
}

beforeEach(() => {
  autoCloseAll();
  toastSuccess.mockClear();
  toastError.mockClear();
  toastDismiss.mockClear();
});

describe("toastActionResult and undo stack", () => {
  it("routes plain success and failure results to the matching toast without queuing undo", () => {
    toastActionResult({ ok: true, message: "Archived" }, UNDO_WINDOW_MS);
    toastActionResult({ ok: false, message: "Nope" }, UNDO_WINDOW_MS);

    expect(toastSuccess).toHaveBeenCalledTimes(1);
    expect(toastSuccess.mock.calls[0]?.[0]).toBe("Archived");
    expect(toastSuccess.mock.calls[0]?.[1]).toBeUndefined();
    expect(toastError).toHaveBeenCalledWith("Nope");
    expect(hasUndo()).toBe(false);
    undoLast();
    expect(toastDismiss).not.toHaveBeenCalled();
  });

  it("runs undo from the toast button for the undo window and reports undo failure without retrying", async () => {
    const okUndo = undoing("Restored");
    toastActionResult(
      { ok: true, message: "Archived", undo: okUndo },
      UNDO_WINDOW_MS
    );
    const opts = toastSuccess.mock.calls[0]?.[1];
    expect(opts?.duration).toBe(UNDO_WINDOW_MS);
    opts?.action?.onClick();
    expect(hasUndo()).toBe(false);
    await flush();
    expect(okUndo).toHaveBeenCalledTimes(1);
    expect(toastSuccess.mock.calls[1]?.[0]).toBe("Restored");

    const failUndo = mock(async (): Promise<TableActionResult> => ({
      ok: false,
      message: "Could not restore",
    }));
    toastActionResult(
      { ok: true, message: "Archived", undo: failUndo },
      UNDO_WINDOW_MS
    );
    toastSuccess.mock.calls[2]?.[1]?.action?.onClick();
    await flush();
    expect(toastError).toHaveBeenCalledWith("Could not restore");
    expect(failUndo).toHaveBeenCalledTimes(1);
  });

  it("pops newest live entry on undoLast, dismisses its toast, and falls back after dismissal or timeout", async () => {
    const older = undoing("Older back");
    const newer = undoing("Newer back");
    toastActionResult(
      { ok: true, message: "First", undo: older },
      UNDO_WINDOW_MS
    );
    toastActionResult(
      { ok: true, message: "Second", undo: newer },
      UNDO_WINDOW_MS
    );
    const newerToastId = toastSuccess.mock.calls[1]?.[1]?.id;

    undoLast();
    await flush();
    expect(toastDismiss).toHaveBeenCalledWith(newerToastId);
    expect(newer).toHaveBeenCalledTimes(1);
    expect(older).not.toHaveBeenCalled();

    // A third entry that times out leaves `older` at the top of the stack.
    toastActionResult(
      { ok: true, message: "Third", undo: undoing("Third back") },
      UNDO_WINDOW_MS
    );
    toastSuccess.mock.calls.at(-1)?.[1]?.onAutoClose?.();

    undoLast();
    await flush();
    expect(older).toHaveBeenCalledTimes(1);
    expect(hasUndo()).toBe(false);
  });

  it("queues a redo when an undo result offers its own undo", async () => {
    const redo = undoing("Done again");
    const undo = mock(async (): Promise<TableActionResult> => ({
      ok: true,
      message: "Back",
      undo: redo,
    }));
    toastActionResult({ ok: true, message: "Archived", undo }, UNDO_WINDOW_MS);

    undoLast();
    await flush();
    expect(hasUndo()).toBe(true);

    undoLast();
    await flush();
    expect(redo).toHaveBeenCalledTimes(1);
  });

  it("runs the undo only once when the toast button and undoLast both fire", async () => {
    const undo = undoing("Back");
    toastActionResult({ ok: true, message: "Archived", undo }, UNDO_WINDOW_MS);
    toastSuccess.mock.calls[0]?.[1]?.action?.onClick();
    undoLast();
    await flush();
    expect(undo).toHaveBeenCalledTimes(1);
  });

  it("notifies subscribers on add/dismiss once per transition and stops after unsubscribe", () => {
    const listener = mock();
    const unsubscribe = subscribeUndo(listener);
    toastActionResult(
      { ok: true, message: "Archived", undo: undoing("Back") },
      UNDO_WINDOW_MS
    );
    expect(listener).toHaveBeenCalledTimes(1);

    toastSuccess.mock.calls[0]?.[1]?.onDismiss?.();
    toastSuccess.mock.calls[0]?.[1]?.onDismiss?.();
    expect(listener).toHaveBeenCalledTimes(2);

    unsubscribe();
    toastActionResult(
      { ok: true, message: "Again", undo: undoing("Back") },
      UNDO_WINDOW_MS
    );
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it("shows an error toast when the undo promise rejects", async () => {
    const undo = mock(async () => {
      throw new Error("network down");
    });
    toastActionResult({ ok: true, message: "Archived", undo }, UNDO_WINDOW_MS);

    undoLast();
    await flush();

    expect(toastError).toHaveBeenCalledWith("Failed to undo");
  });
});
