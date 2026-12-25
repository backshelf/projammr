import { DOCS, SITE } from "@workspace/ui/lib/site";
import { describe, expect, it } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";

const CONTENT = join(import.meta.dir, "../../../../apps/web/src/content/docs");

describe("DOCS", () => {
  it("names only pages the docs have", () => {
    for (const url of Object.values(DOCS)) {
      expect(url.startsWith(`${SITE.url}/docs/`)).toBe(true);
      const path = url.slice(SITE.url.length).replace(/\/(#.*)?$/, "");
      const found = [`${path}.mdx`, `${path}/index.mdx`].some((page) =>
        existsSync(join(CONTENT, page))
      );
      expect({ url, found }).toEqual({ url, found: true });
    }
  });
});
