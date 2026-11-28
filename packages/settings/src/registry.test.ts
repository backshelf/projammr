import { describe, expect, it } from "bun:test";
import {
  SETTINGS,
  isSettingKey,
  settingsFor,
  settingsReceivedBy,
} from "./registry.js";
import type { SettingScope } from "./types.js";

describe("registry", () => {
  it("isSettingKey matches only own registered keys, not prototype properties", () => {
    expect(isSettingKey("editor.rhymePrefix")).toBe(true);
    expect(isSettingKey("editor.nope")).toBe(false);
    expect(isSettingKey("toString")).toBe(false);
  });

  it("settingsFor filters keys by declared scope in registry order", () => {
    for (const scope of ["user", "project", "instance"] as SettingScope[]) {
      expect(settingsFor(scope)).toEqual(
        Object.values(SETTINGS).filter(({ scopes }) =>
          (scopes as readonly SettingScope[]).includes(scope)
        )
      );
    }
    const userKeys = settingsFor("user").map(({ key }) => key);
    expect(userKeys).toContain("editor.rhymePrefix");
    expect(userKeys).not.toContain("instance-access.registration");
  });

  it("settingsReceivedBy excludes admin-only settings from non-admin clients", () => {
    expect(settingsReceivedBy(true)).toEqual(Object.values(SETTINGS));
    const nonAdmin = settingsReceivedBy(false);
    expect(nonAdmin).toEqual(
      Object.values(SETTINGS).filter(({ audience }) => audience !== "admin")
    );
    expect(nonAdmin.map(({ key }) => key)).toContain(
      "instance-access.registration"
    );
  });
});
