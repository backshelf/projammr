import { describe, expect, it } from "bun:test";
import { readdir } from "node:fs/promises";
import { join, relative } from "node:path";

const root = join(import.meta.dir, "..");
const SHOT = /<Screenshot\b([^>]*?)\/?>/g;
const attr = (attrs: string, name: string) =>
  new RegExp(`\\b${name}="([^"]+)"`).exec(attrs)?.[1];

async function sources(): Promise<string[]> {
  const entries = await readdir(join(root, "src"), {
    recursive: true,
    withFileTypes: true,
  });
  return entries
    .filter((e) => e.isFile() && /\.(mdx|astro)$/.test(e.name))
    .filter((e) => e.name !== "Screenshot.astro")
    .map((e) => join(e.parentPath, e.name));
}

describe("screenshots", () => {
  it("every one the site references has been captured in both themes", async () => {
    const missing: string[] = [];
    for (const file of await sources()) {
      const text = await Bun.file(file).text();
      for (const [, attrs = ""] of text.matchAll(SHOT)) {
        const id = attr(attrs, "id");
        if (!id) continue;
        const viewport = attr(attrs, "viewport") ?? "desktop";
        const adaptive = /\badaptive\b(?!\s*=\s*\{false\})/.test(attrs);
        const viewports =
          adaptive && viewport === "desktop"
            ? ["desktop", "phone"]
            : [viewport];
        for (const vp of viewports) {
          for (const theme of ["light", "dark"]) {
            const shot = `src/assets/screenshots/${id}.${theme}.${vp}.webp`;
            if (!(await Bun.file(join(root, shot)).exists())) {
              missing.push(`${relative(root, file)} → ${shot}`);
            }
          }
        }
      }
    }
    expect(missing, "capture them with apps/web/scripts/screenshots").toEqual(
      []
    );
  });

  it("auto-enables phone <source> elements in built docs for desktop embeds with phone captures", async () => {
    const dist = join(root, "dist");
    const docsRoot = join(root, "src/content/docs");
    const docsFiles = (await sources()).filter((file) =>
      file.startsWith(docsRoot)
    );
    let matchedEmbeds = 0;

    for (const file of docsFiles) {
      const text = await Bun.file(file).text();
      const idsWithPhone: string[] = [];
      for (const [, attrs = ""] of text.matchAll(SHOT)) {
        const id = attr(attrs, "id");
        if (!id) continue;
        const viewport = attr(attrs, "viewport") ?? "desktop";
        if (viewport !== "desktop") continue;
        if (/\badaptive\s*=\s*\{false\}/.test(attrs)) continue;
        const [lightPhone, darkPhone] = await Promise.all([
          Bun.file(
            join(root, `src/assets/screenshots/${id}.light.phone.webp`)
          ).exists(),
          Bun.file(
            join(root, `src/assets/screenshots/${id}.dark.phone.webp`)
          ).exists(),
        ]);
        if (lightPhone && darkPhone) {
          idsWithPhone.push(id);
        }
      }
      if (idsWithPhone.length === 0) continue;

      matchedEmbeds += idsWithPhone.length;
      const slug = relative(docsRoot, file)
        .replaceAll("\\", "/")
        .replace(/\/index\.mdx$/, "")
        .replace(/\.mdx$/, "");
      const html = await Bun.file(join(dist, slug, "index.html")).text();
      const phoneSources = html.match(
        /<source\b[^>]*media="\(width (?:<|&lt;) 768px\)"[^>]*srcset="[^"]*\.phone\.[^"]*"[^>]*>/g
      );
      expect(
        phoneSources?.length ?? 0,
        `${slug} should emit light and dark phone <source> tags for each eligible embed`
      ).toBe(idsWithPhone.length * 2);
    }

    expect(matchedEmbeds).toBe(13);
  });
});
