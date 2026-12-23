import pluginNext from "@next/eslint-plugin-next";
import eslintConfigPrettier from "eslint-config-prettier";
import globals from "globals";

import { config as baseConfig } from "./base.js";
import { jsxA11yConfig, reactConfig } from "./react.js";
import { reactHooksConfig } from "./react-hooks.js";

/**
 * A custom ESLint configuration for libraries that use Next.js.
 *
 * @type {import("eslint").Linter.Config}
 * */
export const nextJsConfig = [
  ...baseConfig,
  reactConfig,
  jsxA11yConfig,
  {
    languageOptions: {
      globals: {
        ...globals.serviceworker,
      },
    },
  },
  {
    plugins: {
      "@next/next": pluginNext,
    },
    rules: {
      ...pluginNext.configs.recommended.rules,
      ...pluginNext.configs["core-web-vitals"].rules,
    },
  },
  {
    /* Satori metadata routes (ImageResponse) require raw <img> elements.
       @next/eslint-plugin-next tries to exempt them via
       filename.replace(path.sep, "/"), which only replaces the first
       backslash on Windows and causes cross-OS lint drift. */
    files: ["**/app/**/{opengraph-image,twitter-image,icon}.{js,jsx,ts,tsx}"],
    rules: {
      "@next/next/no-img-element": "off",
    },
  },
  reactHooksConfig,
  eslintConfigPrettier,
];
