import { SETTINGS_COMMANDS } from "@/components/commands/settings";
import type { CommandContext } from "@/components/commands/types";
import { hasUndo, undoLast } from "@/lib/action-toast";
import { describe, expect, it, mock } from "bun:test";

const toggle = SETTINGS_COMMANDS.find(({ id }) => id === "toggle-theme")!;

describe("toggle-theme", () => {
  it("answers to no key, so a stray letter never flips the app", () => {
    expect(toggle.keys ?? []).toEqual([]);
  });

  it("offers an Undo that goes back to following the system", () => {
    const setTheme = mock();
    toggle.run({
      theme: "system",
      resolvedTheme: "dark",
      setTheme,
      undoWindowMs: 5000,
    } as unknown as CommandContext);
    expect(setTheme).toHaveBeenLastCalledWith("light");
    expect(hasUndo()).toBe(true);

    undoLast();
    expect(setTheme).toHaveBeenLastCalledWith("system");
  });
});
