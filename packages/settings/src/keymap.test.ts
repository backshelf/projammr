import { describe, expect, it } from "bun:test";
import { canonicalCombo, isValidCombo, parseCombo } from "./keymap.js";

describe("keymap", () => {
  it("canonicalCombo normalizes letter case (including Caps Lock), layout keys, space, and printable characters", () => {
    expect(canonicalCombo({ key: "d" })).toBe("d");
    expect(canonicalCombo({ key: "J", shiftKey: true })).toBe("shift+j");
    expect(canonicalCombo({ key: "J", shiftKey: false })).toBe("shift+j");
    expect(canonicalCombo({ key: "j", shiftKey: true })).toBe("j");
    expect(canonicalCombo({ key: "Ĵ", shiftKey: true })).toBe("shift+ĵ");
    expect(canonicalCombo({ key: " " })).toBe("space");
    expect(canonicalCombo({ key: " ", shiftKey: true })).toBe("space");
    expect(canonicalCombo({ key: "?", shiftKey: true })).toBe("?");
    expect(canonicalCombo({ key: ":", shiftKey: true })).toBe(":");
  });

  it("canonicalCombo normalizes Cmd/Ctrl to mod, orders mod+shift+alt, and preserves shift on named keys", () => {
    expect(canonicalCombo({ key: "k", metaKey: true })).toBe("mod+k");
    expect(canonicalCombo({ key: "k", ctrlKey: true })).toBe("mod+k");
    expect(canonicalCombo({ key: "Z", ctrlKey: true })).toBe("mod+z");
    expect(canonicalCombo({ key: "z", metaKey: true, shiftKey: true })).toBe(
      "mod+shift+z"
    );
    expect(canonicalCombo({ key: "ArrowRight", shiftKey: true })).toBe(
      "shift+ArrowRight"
    );
    expect(
      canonicalCombo({
        key: "Enter",
        metaKey: true,
        shiftKey: true,
        altKey: true,
      })
    ).toBe("mod+shift+alt+Enter");
  });

  it("canonicalCombo ignores bare modifiers/unnameable keys and round-trips through parseCombo", () => {
    for (const ignored of [
      { key: "Shift", shiftKey: true },
      { key: "Meta", metaKey: true },
      { key: "CapsLock" },
      { key: "Dead" },
      { key: "Process" },
      { key: "AudioVolumeUp" },
    ]) {
      expect(canonicalCombo(ignored)).toBeNull();
    }

    for (const event of [
      { key: "j" },
      { key: "J" },
      { key: "?" },
      { key: "+" },
      { key: "+", metaKey: true },
      { key: "ArrowUp", shiftKey: true },
      { key: "k", metaKey: true, shiftKey: true, altKey: true },
      { key: "∆", altKey: true },
      { key: " ", ctrlKey: true },
      { key: "5" },
    ]) {
      const combo = canonicalCombo(event);
      expect(combo).not.toBeNull();
      expect(parseCombo(combo ?? "")).toBe(combo);
    }
  });

  it("parseCombo canonicalizes aliases, uppercase, modifier order, plus key, and valid two-key chords", () => {
    expect(parseCombo("down")).toBe("ArrowDown");
    expect(parseCombo("enter")).toBe("Enter");
    expect(parseCombo("escape")).toBe("Escape");
    expect(parseCombo("SPACE")).toBe("space");
    expect(parseCombo("pagedown")).toBe("PageDown");
    expect(parseCombo("f12")).toBe("F12");
    expect(parseCombo("J")).toBe("shift+j");
    expect(parseCombo("g G")).toBe("g shift+g");
    expect(parseCombo("alt+shift+mod+Enter")).toBe("mod+shift+alt+Enter");
    expect(parseCombo("+")).toBe("+");
    expect(parseCombo("mod++")).toBe("mod++");
    expect(parseCombo("  n   t ")).toBe("n t");
    expect(parseCombo("g ArrowDown")).toBe("g ArrowDown");
  });

  it("parseCombo and isValidCombo reject invalid chords, redundant shifts, and malformed combos", () => {
    for (const invalid of [
      "G t",
      "mod+g t",
      "5 j",
      "ArrowDown j",
      "g t t",
      "shift+1",
      "shift+?",
      "shift+space",
      "",
      "   ",
      "mod",
      "mod+",
      "ctrl+k",
      "banana",
      "mod+mod+k",
      "Shift",
    ]) {
      expect(parseCombo(invalid), invalid).toBeNull();
      expect(isValidCombo(invalid), invalid).toBe(false);
    }
    expect(isValidCombo("mod+k")).toBe(true);
    expect(isValidCombo("g t")).toBe(true);
  });
});
