import { describe, expect, test } from "bun:test";

import {
  captureShortcut,
  formatShortcut,
  needsModifierMessage,
  shortcutCaps,
} from "./accelerator";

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

  test("requires modifiers for letters with platform-aware refusal copy, allows bare F-keys, and ignores lone modifiers or unknown keys", () => {
    expect(captureShortcut(press("KeyD"), "macos")).toEqual({
      refusal: needsModifierMessage("macos"),
    });
    expect(captureShortcut(press("KeyD", { shiftKey: true }), "macos")).toEqual(
      {
        refusal:
          "A shortcut needs ⌃, ⌥ or ⌘ held with the key, or it would fire while you type.",
      }
    );
    expect(captureShortcut(press("KeyD"), "windows")).toEqual({
      refusal:
        "A shortcut needs Ctrl, Alt or Win held with the key, or it would fire while you type.",
    });
    expect(captureShortcut(press("KeyD"), "linux")).toEqual({
      refusal:
        "A shortcut needs Ctrl, Alt or Super held with the key, or it would fire while you type.",
    });
    expect(captureShortcut(press("F1"))).toEqual({ accelerator: "F1" });
    expect(captureShortcut(press("F24"))).toEqual({ accelerator: "F24" });
    expect(captureShortcut(press("F6", { shiftKey: true }))).toEqual({
      accelerator: "Shift+F6",
    });
    expect(captureShortcut(press("AltLeft", { altKey: true }))).toBeNull();
    expect(captureShortcut(press("Numpad5", { altKey: true }))).toBeNull();
  });

  test("shortcutCaps and formatShortcut adapt modifier glyphs and key caps per platform", () => {
    expect(shortcutCaps("Alt+Shift+D", "macos")).toEqual(["⌥", "⇧", "D"]);
    expect(shortcutCaps("Ctrl+Super+Up", "macos")).toEqual(["⌃", "⌘", "↑"]);
    expect(shortcutCaps("Super+Enter", "macos")).toEqual(["⌘", "↵"]);
    expect(formatShortcut("Alt+Shift+D", "macos")).toBe("⌥⇧D");

    expect(shortcutCaps("Alt+Shift+D", "windows")).toEqual([
      "Alt",
      "Shift",
      "D",
    ]);
    expect(shortcutCaps("Ctrl+Super+Up", "windows")).toEqual([
      "Ctrl",
      "Win",
      "↑",
    ]);
    expect(shortcutCaps("Ctrl+Enter", "windows")).toEqual(["Ctrl", "Enter"]);
    expect(formatShortcut("Alt+Shift+D", "windows")).toBe("Alt+Shift+D");
    expect(formatShortcut("Ctrl+Super+Up", "windows")).toBe("Ctrl+Win+↑");

    expect(shortcutCaps("Alt+Shift+D", "linux")).toEqual(["Alt", "Shift", "D"]);
    expect(shortcutCaps("Ctrl+Super+Up", "linux")).toEqual([
      "Ctrl",
      "Super",
      "↑",
    ]);
    expect(shortcutCaps("Ctrl+Enter", "linux")).toEqual(["Ctrl", "Enter"]);
    expect(formatShortcut("Ctrl+Super+Up", "linux")).toBe("Ctrl+Super+↑");
  });
});
