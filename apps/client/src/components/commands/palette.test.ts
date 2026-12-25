import { afterEach, describe, expect, it, spyOn } from "bun:test";
import {
  INSTALL_COMMAND_ID,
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

describe("install command", () => {
  const command = PALETTE_COMMANDS.find((c) => c.id === INSTALL_COMMAND_ID)!;
  const when = (coarsePointer: boolean) =>
    command.when!({ coarsePointer } as unknown as CommandContext);
  let media: ReturnType<typeof spyOn<Window, "matchMedia">> | undefined;
  afterEach(() => media?.mockRestore());

  it("is offered on a touchscreen until the app is on its home screen", () => {
    expect(when(true)).toBe(true);
    expect(when(false)).toBe(false);
    media = spyOn(window, "matchMedia").mockImplementation(
      (query) =>
        ({
          matches: query === "(display-mode: standalone)",
        }) as MediaQueryList
    );
    expect(when(true)).toBe(false);
  });
});
