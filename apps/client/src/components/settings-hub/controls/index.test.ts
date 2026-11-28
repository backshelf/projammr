import { describe, expect, it } from "bun:test";
import { SETTINGS, type SettingDefinition } from "@workspace/settings";
import { CUSTOM_CONTROLS } from "./custom";

const DEFINITIONS: readonly SettingDefinition[] = Object.values(SETTINGS);

describe("CUSTOM_CONTROLS", () => {
  it("has a registered component for every custom setting", () => {
    const unregistered = DEFINITIONS.flatMap(({ key, control }) =>
      control.kind === "custom" &&
      !Object.hasOwn(CUSTOM_CONTROLS, control.component)
        ? [`${key} → ${control.component}`]
        : []
    );
    expect(unregistered).toEqual([]);
  });
});
