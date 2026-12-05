import { describe, expect, it } from "bun:test";
import { readdir } from "node:fs/promises";
import { join, relative } from "node:path";

import { isNavLinkActive, PRIMARY_NAV } from "../src/nav";
import { SITE } from "../src/site";

const webRoot = join(import.meta.dir, "..");
const dist = join(webRoot, "dist");

async function marketingHtmlFiles(): Promise<string[]> {
  const entries = await readdir(dist, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) =>
      relative(dist, join(entry.parentPath, entry.name)).replaceAll("\\", "/")
    )
    .filter((file) => file.endsWith(".html") && !file.startsWith("docs/"));
}

describe("marketing UI & accessibility invariants (UI-25)", () => {
  it("highlights the Features nav link across /features/* routes", () => {
    const features = PRIMARY_NAV.find((link) => link.label === "Features");
    expect(features).toBeDefined();

    expect(
      isNavLinkActive("/projammr/features/listening/", features!, SITE.basePath)
    ).toBe(true);
    expect(
      isNavLinkActive("/projammr/features/writing/", features!, SITE.basePath)
    ).toBe(true);
    expect(
      isNavLinkActive(
        "/projammr/features/collaboration/",
        features!,
        SITE.basePath
      )
    ).toBe(true);
    expect(isNavLinkActive("/projammr/", features!, SITE.basePath)).toBe(false);
    expect(isNavLinkActive("/projammr/dit/", features!, SITE.basePath)).toBe(
      false
    );
  });

  it("never emits aria-disabled on generic <span> elements across built marketing pages", async () => {
    const pages = await marketingHtmlFiles();
    expect(pages.length).toBeGreaterThan(0);

    for (const page of pages) {
      const html = await Bun.file(join(dist, page)).text();
      expect(html, page).not.toMatch(/<span\b[^>]*\baria-disabled=/i);
    }
  });

  it("renders a skip link targeting #main and a matching <main id='main'> on every marketing page", async () => {
    const pages = await marketingHtmlFiles();
    expect(pages.length).toBeGreaterThan(0);

    for (const page of pages) {
      const html = await Bun.file(join(dist, page)).text();
      expect(html, `${page} skip link`).toMatch(
        /<a\b[^>]*href="#main"[^>]*>\s*Skip to content\s*<\/a>/i
      );
      expect(html, `${page} main landmark`).toMatch(/<main\b[^>]*id="main"/i);
    }
  });

  it("marks Features active with aria-current='page' and 44px coarse tap targets on /features/* pages", async () => {
    for (const slug of ["listening", "writing", "collaboration"]) {
      const page = `features/${slug}/index.html`;
      const html = await Bun.file(join(dist, page)).text();
      expect(html, page).toMatch(
        /<a\b[^>]*aria-current="page"[^>]*>\s*Features\s*<\/a>/i
      );
      expect(html, page).toContain("coarse:min-h-11");
    }
  });

  it("wraps StackDiagram's volumes table in overflow-x-auto on both pricing and stack docs", async () => {
    for (const page of [
      "pricing/index.html",
      "docs/self-hosting/stack/index.html",
    ]) {
      const html = await Bun.file(join(dist, page)).text();
      expect(html, page).toMatch(
        /<div\b[^>]*class="[^"]*\boverflow-x-auto\b[^"]*"[^>]*>\s*<table\b/i
      );
    }
  });

  it("avoids fixed 12rem overflow in PlanList.astro and collapses at stack:", async () => {
    const source = await Bun.file(
      join(webRoot, "src/components/marketing/PlanList.astro")
    ).text();
    expect(source).toContain("minmax(12rem,auto)");
    expect(source).toContain("stack:grid-cols-2");
    expect(source).not.toContain("_12rem]");
  });
});
