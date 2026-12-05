import { describe, expect, it } from "bun:test";
import js from "@eslint/js";
import eslintConfigPrettier from "eslint-config-prettier";
import { config as baseConfig } from "./base.js";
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
});
