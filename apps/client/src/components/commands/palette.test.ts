import { describe, expect, it } from "bun:test";
import {
  KEYBOARD_SHORTCUTS_COMMAND_ID,
  PALETTE_COMMANDS,
} from "@/components/commands/palette";
import type { CommandContext } from "@/components/commands/types";

describe("keyboard-shortcuts command", () => {
  const command = PALETTE_COMMANDS.find(
    (c) => c.id === KEYBOARD_SHORTCUTS_COMMAND_ID
  )!;

  it("hides keyboard shortcuts on coarse pointers and offers them on fine pointers", () => {
    expect(
      command.when!({ coarsePointer: true } as unknown as CommandContext)
    ).toBe(false);
    expect(
      command.when!({ coarsePointer: false } as unknown as CommandContext)
    ).toBe(true);
  });
});
