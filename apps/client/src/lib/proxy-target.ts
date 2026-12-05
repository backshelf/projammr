/**
 * Sandbox CSP matching `apps/server/src/static.ts` so proxied uploaded files
 * always stay isolated in an opaque origin even if upstream omits the header.
 */
export const STATIC_MEDIA_CSP =
  "sandbox; default-src 'none'; frame-ancestors 'none'";

/**
 * Checks whether a single path segment (raw or percent-encoded) is safe to
 * forward into an upstream path without dot-segment or separator traversal.
 */
export function isSafeProxySegment(segment: string): boolean {
  if (!segment || segment === "." || segment === "..") return false;
  if (segment.includes("/") || segment.includes("\\")) return false;
  let decoded: string;
  try {
    decoded = decodeURIComponent(segment);
  } catch {
    return false;
  }
  if (!decoded || decoded === "." || decoded === "..") return false;
  if (decoded.includes("/") || decoded.includes("\\")) return false;
  return true;
}

/**
 * Builds an upstream URL from raw path segments under `requiredPrefix`,
 * returning `null` if any segment attempts traversal or if the resolved URL
 * escapes the API origin or required path prefix.
 */
export function buildSafeProxyTarget(
  baseUrl: string,
  requiredPrefix: string,
  segments: readonly string[],
  alreadyEncoded = false
): URL | null {
  if (segments.length === 0 || !segments.every(isSafeProxySegment)) {
    return null;
  }
  const base = new URL(baseUrl);
  const joined = alreadyEncoded
    ? segments.join("/")
    : segments.map(encodeURIComponent).join("/");
  const target = new URL(`${requiredPrefix}${joined}`, base);
  if (target.origin !== base.origin) return null;
  if (!target.pathname.startsWith(requiredPrefix)) return null;
  return target;
}
