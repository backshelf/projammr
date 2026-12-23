import { describe, expect, it } from "bun:test";
import js from "@eslint/js";
import eslintConfigPrettier from "eslint-config-prettier";
import { config as baseConfig } from "./base.js";
import { designTokens } from "./design-tokens.js";
import { nextJsConfig } from "./next.js";
import { config as reactInternalConfig } from "./react-internal.js";

describe("eslint-config presets", () => {
  it("places eslint-config-prettier last and does not duplicate base recommended presets", () => {
    for (const preset of [baseConfig, nextJsConfig, reactInternalConfig]) {
      expect(preset.at(-1)).toBe(eslintConfigPrettier);
      const jsRecCount = preset.filter(
        (entry) => entry === js.configs.recommended
      ).length;
      expect(jsRecCount).toBe(1);
    }
  });

  it("bans translucent focus-ring utilities in designTokens", () => {
    const rule = designTokens.rules["no-restricted-syntax"];
    const selectors = rule.slice(1).map((entry) => entry.selector);
    expect(
      selectors.some((selector) =>
        selector.includes("ring-(?:ring|sidebar-ring)\\/")
      )
    ).toBe(true);
  });
});
