import { describe, expect, it } from "bun:test";
import { comboKeys, comboLabel } from "./combo-format";

describe("combo-format", () => {
  it("formats modifiers per platform, chords, named keys, and letters", () => {
    expect(comboKeys("mod+k", false)).toEqual([["Ctrl", "K"]]);
    expect(comboKeys("mod+k", true)).toEqual([["⌘", "K"]]);
    expect(comboKeys("g t", false)).toEqual([["G"], ["T"]]);
    expect(comboKeys("shift+ArrowRight", false)).toEqual([["⇧", "→"]]);
    expect(comboKeys("d", false)).toEqual([["D"]]);
  });

  it("joins held keys with + and chord steps with spaces", () => {
    expect(comboLabel("g t", false)).toBe("G T");
    expect(comboLabel("mod+k", true)).toBe("⌘+K");
    expect(comboLabel("?", false)).toBe("?");
  });
});
