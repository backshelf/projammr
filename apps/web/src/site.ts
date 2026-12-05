import { SITE } from "@workspace/ui/lib/site";

/** Facts about the site itself, read by the Astro config, the layouts and the
 * pages. Defined in `@workspace/ui` so the client reads the same values. */
export { SITE };

export type DitPlatformDownload = {
  id: "macos" | "windows" | "linux";
  platform: string;
  label: string;
  asset: string;
  href: string;
  requirements: string;
  note: string;
  secondary?: {
    label: string;
    asset: string;
    href: string;
  };
};

const RELEASE_DOWNLOAD = `${SITE.repository}/releases/latest/download`;

/** dit's release installers across macOS, Windows, and Linux. Each `href` uses
 * GitHub's `latest` redirect so the links never carry a version; asset names
 * stay in lockstep with `.github/workflows/release.yml` (`test/dit-downloads.test.ts`). */
export const DIT_DOWNLOADS: readonly DitPlatformDownload[] = [
  {
    id: "macos",
    platform: "macOS",
    label: "Download for macOS",
    asset: "dit-macos-arm64.dmg",
    href: `${RELEASE_DOWNLOAD}/dit-macos-arm64.dmg`,
    requirements: "Apple silicon · macOS 14 or later",
    note: "Not notarised: the first time, right-click the app and choose Open.",
  },
  {
    id: "windows",
    platform: "Windows",
    label: "Download for Windows",
    asset: "dit-windows-x64-setup.exe",
    href: `${RELEASE_DOWNLOAD}/dit-windows-x64-setup.exe`,
    requirements: "Windows x64 · NSIS installer",
    note: "If SmartScreen warns, choose More info → Run anyway.",
  },
  {
    id: "linux",
    platform: "Linux",
    label: "Download for Linux (.AppImage)",
    asset: "dit-linux-x64.AppImage",
    href: `${RELEASE_DOWNLOAD}/dit-linux-x64.AppImage`,
    requirements: "Linux x64 · AppImage or .deb package",
    note: "Make the AppImage executable, or install the Debian/Ubuntu .deb package.",
    secondary: {
      label: ".deb package",
      asset: "dit-linux-x64.deb",
      href: `${RELEASE_DOWNLOAD}/dit-linux-x64.deb`,
    },
  },
] as const;
