import { describe, expect, it } from "bun:test";
import { settings } from "./keybindings";

describe("keybindings settings", () => {
  it("accepts canonical combos, chords, and unbound commands across all keybinding settings", () => {
    for (const setting of settings) {
      expect(
        setting.schema.safeParse({
          search: ["mod+k", "g g"],
          gone: [],
          stale: ["shift+j"],
        }).success,
        setting.key
      ).toBe(true);
    }
  });

  it("rejects non-canonical combos, more than four combos per command, and empty command ids", () => {
    for (const setting of settings) {
      for (const combo of ["shift+1", "J", "1 g"]) {
        expect(
          setting.schema.safeParse({ search: [combo] }).success,
          `${setting.key}:${combo}`
        ).toBe(false);
      }
      expect(
        setting.schema.safeParse({ a: ["a", "b", "c", "d", "e"] }).success,
        setting.key
      ).toBe(false);
      expect(setting.schema.safeParse({ "": ["a"] }).success, setting.key).toBe(
        false
      );
    }
  });
});
