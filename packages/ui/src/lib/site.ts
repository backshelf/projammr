/** Facts about the product's own site, read by the marketing site
 * (`apps/web`), which names the product itself. The client names the
 * instance it is running against through the brand (`lib/brand.ts`,
 * `lib/brand-context.tsx`) instead of `name` here. `origin` and `basePath`
 * split `url` for Astro's `site` and `base` settings. */
export const SITE = {
  name: "Projammr",
  origin: "https://backshelf.github.io",
  basePath: "/projammr",
  url: "https://backshelf.github.io/projammr",
  repository: "https://github.com/backshelf/projammr",
  license: "AGPL-3.0",
} as const;

/** The desktop platforms dit ships an installer for. */
export type DitPlatform = "macos" | "windows" | "linux";

export type DitPlatformDownload = {
  id: DitPlatform;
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

/**
 * dit's release installers across macOS, Windows and Linux, which the site and
 * the client both offer. Each `href` uses GitHub's `latest` redirect so the
 * links never carry a version; `apps/web/test/dit-downloads.test.ts` checks the
 * asset names against `.github/workflows/release.yml`.
 */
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
];

/**
 * The pages of the public docs the app links to. `site.test.ts` checks each
 * one against `apps/web`'s content, which this package cannot import.
 */
export const DOCS = {
  guide: `${SITE.url}/docs/guide/`,
  dit: `${SITE.url}/docs/dit/`,
  installDit: `${SITE.url}/docs/dit/installing-and-signing-in/`,
  resetLink: `${SITE.url}/docs/self-hosting/operations/#print-a-password-reset-link`,
  https: `${SITE.url}/docs/self-hosting/https/`,
  linkReach: `${SITE.url}/docs/collaboration/share-links/#who-can-open-your-links`,
} as const;
