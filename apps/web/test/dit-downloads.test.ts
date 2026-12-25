import { describe, expect, it } from "bun:test";
import { join } from "node:path";

import { DIT_DOWNLOADS, SITE } from "../src/site";

const webRoot = join(import.meta.dir, "..");
const repoRoot = join(webRoot, "..", "..");
const dist = join(webRoot, "dist");

describe("dit 3-platform download parity (web-e2e-and-infra-10)", () => {
  it("covers every user-facing installer asset published by release.yml", async () => {
    const releaseYml = await Bun.file(
      join(repoRoot, ".github/workflows/release.yml")
    ).text();

    // Extract installer filenames hashed into SHA256SUMS (excluding updater tarballs).
    const shaBlock = releaseYml.match(
      /shasum -a 256\s+([\s\S]*?)>\s*SHA256SUMS/
    );
    expect(shaBlock?.[1]).toBeDefined();

    const releaseInstallers = [...shaBlock![1]!.matchAll(/dit-[^\s\\]+/g)]
      .map((match) => match[0])
      .filter((asset) => !asset.endsWith(".app.tar.gz"))
      .sort();

    expect(releaseInstallers).toEqual([
      "dit-linux-x64.AppImage",
      "dit-linux-x64.deb",
      "dit-macos-arm64.dmg",
      "dit-windows-x64-setup.exe",
    ]);

    const siteAssets = DIT_DOWNLOADS.flatMap((entry) => [
      { asset: entry.asset, href: entry.href },
      ...(entry.secondary ? [entry.secondary] : []),
    ]);

    expect(siteAssets.map((item) => item.asset).sort()).toEqual(
      releaseInstallers
    );
    for (const item of siteAssets) {
      expect(item.href).toBe(
        `${SITE.repository}/releases/latest/download/${item.asset}`
      );
    }

    const ditHtml = await Bun.file(join(dist, "dit/index.html")).text();
    for (const item of siteAssets) {
      expect(ditHtml).toContain(item.href);
    }
  });

  it("offers every installer, and the site at its own address, in the README", async () => {
    const readme = await Bun.file(join(repoRoot, "README.md")).text();

    for (const { href, secondary } of DIT_DOWNLOADS) {
      expect(readme).toContain(href);
      if (secondary) expect(readme).toContain(secondary.href);
    }

    // `.example` never resolves; it belongs in the docs' sample addresses only.
    expect(readme).not.toMatch(/https?:\/\/[^\s)]*\.example\b/);
    const docsLinks = [
      ...readme.matchAll(/\]\((https?:\/\/[^\s)]*\/docs\/[^\s)]*)\)/g),
    ].map((match) => match[1]!);
    expect(docsLinks).not.toBeEmpty();
    for (const link of docsLinks.filter((href) =>
      href.includes("self-hosting")
    )) {
      expect(link).toStartWith(`${SITE.url}/docs/`);
    }
  });

  it("contains no Mac-only claims in marketing pages, navigation, or https.mdx", async () => {
    const files = [
      "src/site.ts",
      "src/nav.ts",
      "src/pages/index.astro",
      "src/pages/dit.astro",
      "src/pages/404.astro",
      "src/content/docs/docs/self-hosting/https.mdx",
    ];
    const forbidden = [
      "Download dit for Mac",
      "dit, the Mac app",
      "dit on your Mac",
      "every Mac you use",
      "one Mac out of it",
      "Mac's Keychain",
      "For Apple silicon Macs",
      "macOS's system trust store only",
      "the Mac that runs",
    ];

    for (const file of files) {
      const text = await Bun.file(join(webRoot, file)).text();
      for (const phrase of forbidden) {
        expect(text, `${file} should not contain "${phrase}"`).not.toContain(
          phrase
        );
      }
    }
  });
});
