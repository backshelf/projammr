import { afterEach, describe, expect, it } from "bun:test";
import { APPEARANCE, THEME_ATTRIBUTE } from "@workspace/settings/appearance";
import { PAPER_DARK, PAPER_LIGHT } from "@workspace/ui/lib/brand-colours";
import { stubGlobal, unstubAllGlobals } from "@workspace/test/globals";
import { DEFAULT_EFFECTIVE_SETTINGS } from "@/lib/settings/effective";
import {
  AMBIENT_STORAGE_KEY,
  CUSTOM_THEME_COLOR_ATTRIBUTE,
  explicitTheme,
  SIGNED_OUT_ATTRIBUTE,
  storeAmbient,
  storedTheme,
  storeTheme,
  syncThemeColor,
  THEME_SCRIPT,
  THEME_STORAGE_KEY,
} from "./script";
import { stubColorScheme } from "./test-support";

const root = document.documentElement;

function stubStorage(entries: Record<string, string> | null) {
  const store = new Map(Object.entries(entries ?? {}));
  stubGlobal(
    "localStorage",
    entries === null
      ? {
          getItem: () => {
            throw new Error("denied");
          },
          setItem: () => {
            throw new Error("denied");
          },
        }
      : {
          getItem: (key: string) => store.get(key) ?? null,
          setItem: (key: string, value: string) => store.set(key, value),
        }
  );
  return store;
}

function runOn(
  theme: string,
  osDark: boolean,
  stored: Record<string, string> | null = {},
  signedOut = true
) {
  root.classList.remove("light", "dark");
  stubColorScheme(osDark);
  stubStorage(stored);
  root.setAttribute(THEME_ATTRIBUTE, theme);
  if (signedOut) root.setAttribute(SIGNED_OUT_ATTRIBUTE, "");
  else root.removeAttribute(SIGNED_OUT_ATTRIBUTE);
  new Function(THEME_SCRIPT)();
  return [...root.classList].filter((name) => /^(light|dark)$/.test(name));
}

afterEach(() => {
  root.removeAttribute(THEME_ATTRIBUTE);
  root.removeAttribute(SIGNED_OUT_ATTRIBUTE);
  root.removeAttribute(CUSTOM_THEME_COLOR_ATTRIBUTE);
  root.removeAttribute(APPEARANCE.ambient.attribute);
  root.classList.remove("light", "dark");
  for (const meta of document.querySelectorAll('meta[name="theme-color"]')) {
    meta.remove();
  }
  unstubAllGlobals();
});

describe("THEME_SCRIPT", () => {
  it("applies OS preference for system theme and leaves server-rendered explicit themes untouched", () => {
    expect(runOn("system", true)).toEqual(["dark"]);
    expect(runOn("system", false)).toEqual(["light"]);
    expect(runOn("dark", false, { [THEME_STORAGE_KEY]: "light" })).toEqual([]);
    expect(runOn("light", true, { [THEME_STORAGE_KEY]: "dark" })).toEqual([]);
  });

  it("honours stored theme when signed out on system theme, ignoring it when signed in or invalid", () => {
    expect(runOn("system", false, { [THEME_STORAGE_KEY]: "dark" })).toEqual([
      "dark",
    ]);
    expect(runOn("system", true, { [THEME_STORAGE_KEY]: "light" })).toEqual([
      "light",
    ]);
    expect(
      runOn("system", false, { [THEME_STORAGE_KEY]: "dark" }, false)
    ).toEqual(["light"]);
    expect(runOn("system", false, { [THEME_STORAGE_KEY]: "sepia" })).toEqual([
      "light",
    ]);
  });

  it("falls back to OS preference and never throws when localStorage is denied", () => {
    expect(runOn("system", true, null)).toEqual(["dark"]);
    expect(() => storeTheme("dark")).not.toThrow();
    expect(storedTheme()).toBeNull();
  });

  it("carries no explicit theme class on the precached offline page under default settings", () => {
    expect(
      explicitTheme(DEFAULT_EFFECTIVE_SETTINGS.values["appearance.theme"])
    ).toBeUndefined();
  });

  it("round-trips valid light/dark themes through storage and ignores invalid entries", () => {
    stubStorage({});
    storeTheme("dark");
    expect(storedTheme()).toBe("dark");
    stubStorage({ [THEME_STORAGE_KEY]: "sepia" });
    expect(storedTheme()).toBeNull();
  });

  it("syncs <meta name='theme-color'> to PAPER_DARK / PAPER_LIGHT in both THEME_SCRIPT and syncThemeColor", () => {
    const meta = document.createElement("meta");
    meta.setAttribute("name", "theme-color");
    meta.setAttribute("content", PAPER_LIGHT);
    document.head.append(meta);

    runOn("system", true);
    expect(meta.getAttribute("content")).toBe(PAPER_DARK);

    runOn("light", true);
    expect(meta.getAttribute("content")).toBe(PAPER_LIGHT);

    syncThemeColor("dark");
    expect(meta.getAttribute("content")).toBe(PAPER_DARK);
  });

  it("preserves custom instance brand.themeColour when data-custom-theme-color is set on <html>", () => {
    // eslint-disable-next-line no-restricted-syntax -- fixture custom instance brand.themeColour
    const customColor = "#1f4e79";
    const meta = document.createElement("meta");
    meta.setAttribute("name", "theme-color");
    meta.setAttribute("content", customColor);
    document.head.append(meta);

    root.setAttribute(CUSTOM_THEME_COLOR_ATTRIBUTE, "");

    runOn("system", true);
    expect(meta.getAttribute("content")).toBe(customColor);

    runOn("light", true);
    expect(meta.getAttribute("content")).toBe(customColor);

    syncThemeColor("dark");
    expect(meta.getAttribute("content")).toBe(customColor);
  });

  it("restores data-ambient='off' before paint when signed out, ignores it when signed in, and handles denied storage", () => {
    runOn("system", false, { [AMBIENT_STORAGE_KEY]: "off" }, true);
    expect(root.getAttribute(APPEARANCE.ambient.attribute)).toBe("off");

    root.removeAttribute(APPEARANCE.ambient.attribute);
    runOn("system", false, { [AMBIENT_STORAGE_KEY]: "off" }, false);
    expect(root.getAttribute(APPEARANCE.ambient.attribute)).toBeNull();

    root.removeAttribute(APPEARANCE.ambient.attribute);
    runOn("system", false, { [AMBIENT_STORAGE_KEY]: "on" }, true);
    expect(root.getAttribute(APPEARANCE.ambient.attribute)).toBeNull();

    stubStorage(null);
    expect(() => storeAmbient("off")).not.toThrow();
    expect(() => runOn("system", false, null, true)).not.toThrow();
  });
});
