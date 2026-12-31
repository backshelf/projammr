import { describe, expect, it } from "bun:test";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";

import { normalizeBasePath, stripBasePath } from "../src/lib/urls";
import { SITE } from "../src/site";

const HREF = /\bhref="([^"]*)"/g;
const ID = /\bid="([^"]*)"/g;

const urlOf = (file: string) =>
  "/" + file.replace(/(^|\/)index\.html$/, "$1").replace(/\\/g, "/");

async function builtFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) =>
      relative(dir, join(entry.parentPath, entry.name)).replaceAll("\\", "/")
    );
}

async function brokenMarketingLinks(
  dir: string,
  basePath = ""
): Promise<string[]> {
  const basePrefix = normalizeBasePath(basePath);
  const files = new Set(await builtFiles(dir));
  const pages = [...files].filter((file) => file.endsWith(".html"));
  const idsOf = new Map<string, Set<string>>();
  const ids = async (file: string) => {
    let found = idsOf.get(file);
    if (!found) {
      const html = await Bun.file(join(dir, file)).text();
      found = new Set([...html.matchAll(ID)].map(([, id]) => id!));
      idsOf.set(file, found);
    }
    return found;
  };
  const fileFor = (path: string): string | undefined => {
    const decoded = decodeURIComponent(path);
    if (
      basePrefix !== "" &&
      decoded !== basePrefix &&
      !decoded.startsWith(`${basePrefix}/`)
    ) {
      return undefined;
    }
    const bare = stripBasePath(decoded, basePrefix).replace(/^\//, "");
    return [
      bare.endsWith("/") || bare === "" ? `${bare}index.html` : bare,
      `${bare}.html`,
      `${bare}/index.html`,
    ].find((candidate) => files.has(candidate));
  };

  const broken: string[] = [];
  for (const page of pages) {
    const html = await Bun.file(join(dir, page)).text();
    const pageUrl = `${basePrefix}${urlOf(page)}`;
    const base = new URL(pageUrl, "https://site.invalid");
    for (const [, raw] of html.matchAll(HREF)) {
      const href = raw!.replaceAll("&amp;", "&");
      if (href === "" || /^[a-z][a-z0-9+.-]*:/i.test(href)) continue;
      if (href.startsWith("//")) continue;
      const url = new URL(href, base);
      const target = fileFor(url.pathname);
      /* Links between docs pages are the Starlight validator's to judge. */
      if (
        page.startsWith("docs/") &&
        stripBasePath(url.pathname, basePrefix).startsWith("/docs/")
      )
        continue;
      const hash = decodeURIComponent(url.hash.slice(1));
      if (!target) broken.push(`${urlOf(page)} → ${href}`);
      else if (
        hash &&
        target.endsWith(".html") &&
        !(await ids(target)).has(hash)
      )
        broken.push(`${urlOf(page)} → ${href} (no #${hash})`);
    }
  }
  return broken;
}

describe("marketing link validation", () => {
  it("reports missing pages, missing anchors, and unprefixed base-path links while passing valid links", async () => {
    const dir = await mkdtemp(join(tmpdir(), "marketing-links-"));
    const write = async (path: string, body: string) => {
      await mkdir(dirname(join(dir, path)), { recursive: true });
      await writeFile(join(dir, path), body);
    };
    try {
      await write(
        "index.html",
        `<a href="/pricing/">p</a><a href="/#plans">h</a><a href="#plans">self</a>` +
          `<link href="/favicon.svg"><a href="https://example.com/x">out</a>` +
          `<section id="plans"></section>`
      );
      await write("pricing/index.html", `<a href="../">home</a>`);
      await write("favicon.svg", "<svg/>");
      await write("docs/index.html", `<a href="/docs/nowhere/">docs</a>`);
      expect(await brokenMarketingLinks(dir)).toEqual([]);

      await write("dit/index.html", `<a href="/features/nowhere/">x</a>`);
      await write("ai/index.html", `<a href="/#download">x</a>`);
      await write("docs/dit/index.html", `<a href="/dit/#gone">x</a>`);
      expect((await brokenMarketingLinks(dir)).sort()).toEqual([
        "/ai/ → /#download (no #download)",
        "/dit/ → /features/nowhere/",
        "/docs/dit/ → /dit/#gone (no #gone)",
      ]);

      const baseDir = await mkdtemp(join(tmpdir(), "marketing-links-base-"));
      try {
        await mkdir(join(baseDir, "pricing"), { recursive: true });
        await writeFile(
          join(baseDir, "index.html"),
          `<a href="/projammr/pricing/">p</a><a href="/projammr/#plans">h</a><section id="plans"></section>`
        );
        await writeFile(
          join(baseDir, "pricing/index.html"),
          `<a href="/pricing/">missing base</a>`
        );
        expect(await brokenMarketingLinks(baseDir, "/projammr")).toEqual([
          "/pricing/ → /pricing/",
        ]);
      } finally {
        await rm(baseDir, { recursive: true, force: true });
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("built pages link only to marketing pages, files and anchors the build wrote", async () => {
    const dist = join(import.meta.dir, "..", "dist");
    expect(await brokenMarketingLinks(dist, SITE.basePath)).toEqual([]);
  });
});
