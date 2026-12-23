import { describe, expect, it } from "bun:test";
import {
  KEYBOARD_SHORTCUTS_COMMAND_ID,
  PALETTE_COMMANDS,
  PALETTE_SCOPE,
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

describe("command-palette binding", () => {
  it("allows mod+k inside inputs and in PALETTE_SCOPE without widening single-letter shortcuts", () => {
    const palette = PALETTE_COMMANDS.find((c) => c.id === "command-palette")!;
    const search = PALETTE_COMMANDS.find((c) => c.id === "search")!;
    const shortcuts = PALETTE_COMMANDS.find(
      (c) => c.id === KEYBOARD_SHORTCUTS_COMMAND_ID
    )!;

    expect(palette.allowInInput).toBe(true);
    expect(palette.alsoIn).toEqual([PALETTE_SCOPE.name]);
    expect(search.allowInInput).toBeFalsy();
    expect(search.alsoIn).toBeUndefined();
    expect(shortcuts.allowInInput).toBeFalsy();
    expect(shortcuts.alsoIn).toBeUndefined();
  });
});
