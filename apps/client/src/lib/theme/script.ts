import {
  APPEARANCE,
  THEME_ATTRIBUTE,
  type AppearanceValue,
  type Theme,
} from "@workspace/settings/appearance";
import { PAPER_DARK, PAPER_LIGHT } from "@workspace/ui/lib/brand-colours";

/** The colour scheme a theme puts on `<html>` as a class. */
export type ResolvedTheme = Exclude<Theme, "system">;

/** Matches when the OS asks for dark; a `system` theme follows it. */
export const DARK_SCHEME_QUERY = "(prefers-color-scheme: dark)";

const SYSTEM = "system" satisfies Theme;
const DARK = "dark" satisfies ResolvedTheme;
const LIGHT = "light" satisfies ResolvedTheme;

/** The `<meta name="theme-color">` hex value for a resolved theme. */
function themeColorFor(resolved: ResolvedTheme): string {
  return resolved === DARK ? PAPER_DARK : PAPER_LIGHT;
}

/**
 * Marks an `<html>` whose instance configured a custom `brand.themeColour`.
 * When present, `THEME_SCRIPT` and `syncThemeColor` leave `<meta name="theme-color">`
 * alone instead of overwriting it with paper colours.
 */
export const CUSTOM_THEME_COLOR_ATTRIBUTE = "data-custom-theme-color";

/**
 * Keeps `<meta name="theme-color">` aligned with the resolved light/dark theme
 * so iOS Safari and Android Chrome status bars follow manual theme overrides
 * instead of staying pinned to the OS `prefers-color-scheme` media query.
 * Skips syncing when the instance declares a custom `brand.themeColour`.
 */
export function syncThemeColor(resolved: ResolvedTheme): void {
  if (typeof document === "undefined") return;
  if (document.documentElement.hasAttribute(CUSTOM_THEME_COLOR_ATTRIBUTE)) {
    return;
  }
  const color = themeColorFor(resolved);
  const metas = document.querySelectorAll<HTMLMetaElement>(
    'meta[name="theme-color"]'
  );
  if (metas.length > 0) {
    for (const meta of metas) {
      if (meta.getAttribute("content") !== color) {
        meta.setAttribute("content", color);
      }
    }
    return;
  }
  const meta = document.createElement("meta");
  meta.setAttribute("name", "theme-color");
  meta.setAttribute("content", color);
  document.head.append(meta);
}

/** The class a theme names by itself; a `system` one needs the OS's answer. */
export function explicitTheme(theme: Theme): ResolvedTheme | undefined {
  return theme === SYSTEM ? undefined : theme;
}

/**
 * Where a signed-in viewer's theme is kept for the pages that render without
 * their session, the precached offline page above all.
 */
export const THEME_STORAGE_KEY = "pj-theme";

/** Keeps the viewer's theme for `THEME_SCRIPT`; storage that refuses is skipped. */
export function storeTheme(theme: Theme) {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Private mode or a full quota: the script falls back to the OS scheme.
  }
}

/**
 * The `light` or `dark` theme `storeTheme` last kept, or `null` when none is
 * or storage refuses. `THEME_SCRIPT` applies the same rule in the page.
 */
export function storedTheme(): ResolvedTheme | null {
  try {
    const kept = localStorage.getItem(THEME_STORAGE_KEY);
    return kept === DARK || kept === LIGHT ? kept : null;
  } catch {
    return null;
  }
}

/**
 * Where a signed-out visitor's ambient motion preference is kept so
 * `THEME_SCRIPT` can restore `data-ambient="off"` before first paint.
 */
export const AMBIENT_STORAGE_KEY = "pj-ambient";

/** Keeps a signed-out visitor's ambient preference; storage that refuses is skipped. */
export function storeAmbient(ambient: AppearanceValue<"ambient">) {
  try {
    localStorage.setItem(AMBIENT_STORAGE_KEY, ambient);
  } catch {
    // Private mode or a full quota: the toggle still works for the current page.
  }
}

/**
 * Marks an `<html>` the root layout rendered without a session. Only such a
 * page takes the kept theme for `system` or the kept ambient preference; a
 * signed-in viewer's settings come from the server and `SettingsProvider`.
 */
export const SIGNED_OUT_ATTRIBUTE = "data-signed-out";

/**
 * The root layout's inline `<head>` script, run before the first paint. An
 * explicit theme is already in the server's `<html>` class; a `system` one
 * cannot be, since only the browser knows the viewer's scheme, so this adds
 * the class of the theme `storeTheme` last kept when the page is signed out
 * and that is `light` or `dark`, and otherwise the one `matchMedia` asks for.
 * On signed-out pages it also restores `data-ambient="off"` from `storeAmbient`
 * so paused visitors see no first-paint motion flash.
 * It is a constant, so the content security policy allows it by its hash
 * (`next.config.ts`), and this module imports nothing from React or Next so
 * the config can load it.
 */
export const THEME_SCRIPT = `(function(){var root=document.documentElement;var signedOut=root.hasAttribute(${JSON.stringify(SIGNED_OUT_ATTRIBUTE)});if(signedOut){try{if(localStorage.getItem(${JSON.stringify(AMBIENT_STORAGE_KEY)})==="off"){root.setAttribute(${JSON.stringify(APPEARANCE.ambient.attribute)},"off")}}catch(e){}}var attr=root.getAttribute(${JSON.stringify(THEME_ATTRIBUTE)});var resolved;if(attr===${JSON.stringify(SYSTEM)}){var saved;if(signedOut){try{saved=localStorage.getItem(${JSON.stringify(THEME_STORAGE_KEY)})}catch(e){}}resolved=saved===${JSON.stringify(DARK)}||saved===${JSON.stringify(LIGHT)}?saved:matchMedia(${JSON.stringify(DARK_SCHEME_QUERY)}).matches?${JSON.stringify(DARK)}:${JSON.stringify(LIGHT)};root.classList.add(resolved)}else if(attr===${JSON.stringify(DARK)}||attr===${JSON.stringify(LIGHT)}){resolved=attr}else if(root.classList.contains(${JSON.stringify(DARK)})){resolved=${JSON.stringify(DARK)}}else if(root.classList.contains(${JSON.stringify(LIGHT)})){resolved=${JSON.stringify(LIGHT)}}if(resolved&&!root.hasAttribute(${JSON.stringify(CUSTOM_THEME_COLOR_ATTRIBUTE)})){var color=resolved===${JSON.stringify(DARK)}?${JSON.stringify(PAPER_DARK)}:${JSON.stringify(PAPER_LIGHT)};var metas=document.querySelectorAll('meta[name="theme-color"]');if(metas.length){for(var i=0;i<metas.length;i++){metas[i].setAttribute("content",color)}}else if(document.head){var m=document.createElement("meta");m.setAttribute("name","theme-color");m.setAttribute("content",color);document.head.appendChild(m)}}})()`;
