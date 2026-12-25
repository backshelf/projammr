import type { ViewportTier } from "@workspace/ui/hooks/use-mobile";

// Tablets (iPad, Android tablets, Kindle Silk) sit at or above the 768px `md`
// breakpoint, so they receive the desktop tier during SSR; iPad Safari's UA
// also carries `Mobile/...`, so tablets are checked before phone tokens.
const TABLET_UA_RE = /\b(?:ipad|tablet|playbook|silk)\b/i;

const MOBILE_PHONE_UA_RE =
  /android.+mobile|\b(?:iphone|ipod|windows phone|blackberry|bb10|iemobile|opera mini|opera mobi|mobile)\b/i;

/**
 * Resolves the initial viewport tier for SSR from request headers.
 *
 * Prefers the low-entropy `Sec-CH-UA-Mobile` client hint (`?1` / `?0`) when
 * present, falling back to `User-Agent` detection for browsers that omit client
 * hints (such as Safari and Firefox). Live `window.matchMedia` reconciles on
 * the client after hydration if the hint disagrees with the actual window size.
 */
export function resolveViewportTier(
  requestHeaders: Pick<Headers, "get">
): ViewportTier {
  const chMobile = requestHeaders.get("sec-ch-ua-mobile")?.trim();
  if (chMobile === "?1") return "mobile";
  if (chMobile === "?0") return "desktop";

  const userAgent = requestHeaders.get("user-agent") ?? "";
  if (!userAgent || TABLET_UA_RE.test(userAgent)) return "desktop";
  return MOBILE_PHONE_UA_RE.test(userAgent) ? "mobile" : "desktop";
}
