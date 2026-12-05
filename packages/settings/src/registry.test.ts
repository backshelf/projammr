import { describe, expect, it } from "bun:test";
import {
  SETTINGS,
  isSettingKey,
  settingsFor,
  settingsReceivedBy,
} from "./registry.js";
import type { SettingScope } from "./types.js";
import { valuesSchema } from "./values.js";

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

  it("restricts project-specific FK defaults to project scope and aligns numeric bounds", () => {
    const instanceSchema = valuesSchema(settingsFor("instance"));
    const projectSchema = valuesSchema(settingsFor("project"));

    for (const key of [
      "project-defaults.trackStatusId",
      "project-defaults.collectionStatusId",
      "project-defaults.labelIds",
    ] as const) {
      const value = key === "project-defaults.labelIds" ? [1, 2] : 1;
      expect(instanceSchema.safeParse({ [key]: value }).success).toBe(false);
      expect(projectSchema.safeParse({ [key]: value }).success).toBe(true);
    }

    // auditTooShortSeconds allows 0 matching its control min, and rejects out-of-range values.
    expect(
      SETTINGS["project-audio.auditTooShortSeconds"].schema.safeParse(0).success
    ).toBe(true);
    expect(
      SETTINGS["project-audio.auditTooShortSeconds"].schema.safeParse(0.25)
        .success
    ).toBe(true);
    expect(
      SETTINGS["project-audio.auditTooShortSeconds"].schema.safeParse(99999)
        .success
    ).toBe(false);
    expect(
      SETTINGS["project-audio.auditHotPeakDbtp"].schema.safeParse(100).success
    ).toBe(false);
    expect(
      SETTINGS["project-audio.auditNearSilentLufs"].schema.safeParse(-200)
        .success
    ).toBe(false);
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
