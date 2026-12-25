/** The browsers whose own menu adds the app to a home screen, by where it is. */
export type InstallPlatform = "apple" | "android";

/**
 * Which steps put the app on this device's home screen. iPadOS calls itself a
 * Mac, and only its touch points tell the two apart. Anything that is not
 * Apple's gets the menu steps, which every other phone browser shares.
 */
export function installPlatformOf({
  userAgent,
  maxTouchPoints,
}: Pick<Navigator, "userAgent" | "maxTouchPoints">): InstallPlatform {
  if (/iPhone|iPad|iPod/.test(userAgent)) return "apple";
  if (/Macintosh/.test(userAgent) && maxTouchPoints > 1) return "apple";
  return "android";
}

export const INSTALL_STEPS: Record<InstallPlatform, readonly string[]> = {
  apple: [
    "Tap the browser's Share button.",
    "Choose Add to Home Screen.",
    "Tap Add.",
  ],
  android: [
    "Open the browser's ⋮ menu.",
    "Choose Add to Home screen or Install app.",
    "Confirm.",
  ],
};

/**
 * Whether this page was opened from the home screen rather than in a browser.
 * Safari says so with a property of its own; everything else by display mode.
 */
export function runsInstalled(): boolean {
  if (typeof window === "undefined") return false;
  return (
    (navigator as Navigator & { standalone?: boolean }).standalone === true ||
    window.matchMedia("(display-mode: standalone)").matches
  );
}
