import { describe, expect, it } from "bun:test";
import js from "@eslint/js";
import { ESLint } from "eslint";
import eslintConfigPrettier from "eslint-config-prettier";
import { config as baseConfig } from "./base.js";
import { designTokens } from "./design-tokens.js";
import { labelInName } from "./label-in-name.js";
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

  it("includes jsx-a11y rules in React presets and flags ARIA and label violations", async () => {
    for (const preset of [nextJsConfig, reactInternalConfig]) {
      const eslint = new ESLint({
        overrideConfigFile: true,
        overrideConfig: preset,
      });

      const lint = async (jsx) => {
        const [result] = await eslint.lintText(
          `export function Sample() { return (${jsx}); }\n`,
          { filePath: "Sample.tsx" }
        );
        return result.messages.map((message) => message.ruleId);
      };

      expect(await lint(`<div role="not-a-role" />`)).toContain(
        "jsx-a11y/aria-role"
      );
      expect(await lint(`<button aria-notreal="true">Go</button>`)).toContain(
        "jsx-a11y/aria-props"
      );
      expect(await lint(`<button aria-checked="true">Go</button>`)).toContain(
        "jsx-a11y/role-supports-aria-props"
      );
      expect(
        await lint(
          `<div><button type="button" role="menuitemcheckbox" aria-checked={true}>Lyrics</button></div>`
        )
      ).toContain("jsx-a11y-extra/aria-required-parent");
      expect(await lint(`<button type="button"><svg /></button>`)).toContain(
        "jsx-a11y/control-has-associated-label"
      );

      expect(
        await lint(
          `<div role="menu"><button type="button" role="menuitemcheckbox" aria-checked={true}>Lyrics</button></div>`
        )
      ).toEqual([]);
      expect(
        await lint(
          `<button type="button" aria-label="Close"><svg aria-hidden="true" /></button>`
        )
      ).toEqual([]);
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

  it("flags interactive controls whose aria-label omits or splits visible JSX text", async () => {
    const eslint = new ESLint({
      overrideConfigFile: true,
      overrideConfig: [...nextJsConfig, labelInName],
    });

    const lint = async (jsx) => {
      const [result] = await eslint.lintText(
        `export const active = true; export const id = "abc";\nexport function Sample() { return (${jsx}); }\n`,
        { filePath: "Sample.tsx" }
      );
      return result.messages.map((message) => message.ruleId);
    };

    expect(
      await lint(
        `<button type="button" aria-label="Change status">Set status</button>`
      )
    ).toContain("label-in-name/no-overriding-aria-label");

    expect(
      await lint(
        `<a href="/zip" aria-label={\`Download commit \${id} with samples\`}>Download with samples</a>`
      )
    ).toContain("label-in-name/no-overriding-aria-label");

    expect(
      await lint(
        `<button type="button" aria-label={\`Add to \${id}\`}>{active ? "Cancel" : "+ Add"}</button>`
      )
    ).toContain("label-in-name/no-overriding-aria-label");

    expect(
      await lint(
        `<button type="button">Set status<span className="sr-only">, change status</span></button>`
      )
    ).toEqual([]);

    expect(
      await lint(
        `<button type="button" aria-label="Close"><svg aria-hidden="true" /></button>`
      )
    ).toEqual([]);

    expect(
      await lint(
        `<button type="button" aria-label="Lab active, open Lab">LAB</button>`
      )
    ).toEqual([]);
  });
});
