import type { DitPlatform } from "@workspace/ui/lib/site";

/** The page that says what dit is, where to get it and how to sign it in. */
export const DIT_SETUP_HREF = "/device";

/**
 * The platform whose dit installer runs on this browser's computer; null on a
 * phone, a tablet or anything else dit has no installer for. iPadOS calls
 * itself a Mac, and only its touch points tell the two apart.
 */
export function ditPlatformOf({
  userAgent,
  maxTouchPoints,
}: Pick<Navigator, "userAgent" | "maxTouchPoints">): DitPlatform | null {
  if (/Android|iPhone|iPad|iPod|CrOS/.test(userAgent)) return null;
  if (/Windows NT/.test(userAgent)) return "windows";
  if (/Macintosh/.test(userAgent)) return maxTouchPoints > 1 ? null : "macos";
  if (/Linux/.test(userAgent)) return "linux";
  return null;
}
