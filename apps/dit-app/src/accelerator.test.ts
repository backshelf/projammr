import { describe, expect, test } from "bun:test";

import { captureShortcut, NEEDS_A_MODIFIER, shortcutCaps } from "./accelerator";

type Press = Parameters<typeof captureShortcut>[0];

function press(code: string, held: Partial<Press> = {}): Press {
  return {
    code,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    metaKey: false,
    ...held,
  };
}

describe("accelerator", () => {
  test("captures modifiers in Ctrl+Alt+Shift+Super order and maps physical keys", () => {
    expect(
      captureShortcut(press("KeyD", { altKey: true, shiftKey: true }))
    ).toEqual({ accelerator: "Alt+Shift+D" });
    expect(
      captureShortcut(
        press("Space", {
          metaKey: true,
          shiftKey: true,
          altKey: true,
          ctrlKey: true,
        })
      )
    ).toEqual({ accelerator: "Ctrl+Alt+Shift+Super+Space" });

    for (const [code, key] of [
      ["Digit1", "1"],
      ["F5", "F5"],
      ["ArrowUp", "Up"],
      ["Comma", "Comma"],
    ] as const) {
      expect(captureShortcut(press(code, { metaKey: true }))).toEqual({
        accelerator: `Super+${key}`,
      });
    }
  });

  test("requires modifiers for letters, allows bare F-keys, and ignores lone modifiers or unknown keys", () => {
    expect(captureShortcut(press("KeyD"))).toEqual({
      refusal: NEEDS_A_MODIFIER,
    });
    expect(captureShortcut(press("KeyD", { shiftKey: true }))).toEqual({
      refusal: NEEDS_A_MODIFIER,
    });
    expect(captureShortcut(press("F1"))).toEqual({ accelerator: "F1" });
    expect(captureShortcut(press("F24"))).toEqual({ accelerator: "F24" });
    expect(captureShortcut(press("F6", { shiftKey: true }))).toEqual({
      accelerator: "Shift+F6",
    });
    expect(captureShortcut(press("AltLeft", { altKey: true }))).toBeNull();
    expect(captureShortcut(press("Numpad5", { altKey: true }))).toBeNull();
  });

  test("shortcutCaps prints modifier glyphs and key caps", () => {
    expect(shortcutCaps("Alt+Shift+D")).toEqual(["⌥", "⇧", "D"]);
    expect(shortcutCaps("Ctrl+Super+Up")).toEqual(["⌃", "⌘", "↑"]);
  });
});
