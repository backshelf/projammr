import { beforeEach, describe, expect, it, mock } from "bun:test";
import type { TableActionResult } from "@/components/tables/generic-table-types";
import type {
  ActionContext,
  CommandContext,
} from "@/components/commands/types";

const toastSuccess = mock();
const toastDismiss = mock();
mock.module("sonner", () => ({
  toast: { success: toastSuccess, error: mock(), dismiss: toastDismiss },
}));

const { HISTORY_COMMANDS } = await import("@/components/commands/history");
const { toastActionResult } = await import("@/lib/action-toast");

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function makeContext(): CommandContext {
  return {
    repeatLast: () => {},
    count: 1,
    surface: undefined,
  } as unknown as ActionContext & CommandContext;
}

const undoCommand = HISTORY_COMMANDS.find((c) => c.id === "undo")!;
const repeatCommand = HISTORY_COMMANDS.find(
  (c) => c.id === "repeat-last-command"
)!;

beforeEach(() => {
  for (const call of [...toastSuccess.mock.calls]) call[1]?.onAutoClose?.();
  toastSuccess.mockClear();
  toastDismiss.mockClear();
});

describe("HISTORY_COMMANDS", () => {
  it("makes undo available only while a toast offers Undo, runs it, and keeps history commands non-repeatable", async () => {
    expect(undoCommand.repeatable).toBeUndefined();
    expect(repeatCommand.repeatable).toBeUndefined();
    expect(undoCommand.when?.(makeContext())).toBe(false);

    const undo = mock(async (): Promise<TableActionResult> => ({
      ok: true,
      message: "Back",
    }));
    toastActionResult({ ok: true, message: "Archived", undo });
    expect(undoCommand.when?.(makeContext())).toBe(true);

    void undoCommand.run(makeContext());
    await flush();

    expect(undo).toHaveBeenCalledTimes(1);
    expect(undoCommand.when?.(makeContext())).toBe(false);
  });
});
