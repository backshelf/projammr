/**
 * The cookie the browser keeps the desktop right-rail collapse state in, so
 * server renders of entity pages match the user's preference on first paint
 * instead of collapsing after hydration.
 */
export const RAIL_COOKIE = "rail_collapsed";

/** A year: matches `viewer_zone` so returning desktop users keep their rail
 *  preference across visits. */
const MAX_AGE = 60 * 60 * 24 * 365;

/** Parses the server-read `rail_collapsed` cookie value into a boolean. */
export function railCollapsedFromCookie(value: string | undefined): boolean {
  return value === "1";
}

/** Formats the `document.cookie` assignment for the right-rail state. */
export function railCookie(collapsed: boolean): string {
  return `${RAIL_COOKIE}=${collapsed ? "1" : "0"}; path=/; max-age=${MAX_AGE}; samesite=lax`;
}

/**
 * Reads `rail_collapsed` from a `document.cookie` string. Returns `null` when
 * the cookie is absent or holds an unrecognised value so callers can tell
 * "not yet migrated" apart from an explicit `"0"`.
 */
export function readRailCookieFromDocument(
  cookieString: string
): boolean | null {
  if (!cookieString) return null;
  const prefix = `${RAIL_COOKIE}=`;
  for (const part of cookieString.split(";")) {
    const trimmed = part.trim();
    if (!trimmed.startsWith(prefix)) continue;
    const value = trimmed.slice(prefix.length);
    if (value === "1") return true;
    if (value === "0") return false;
    return null;
  }
  return null;
}
