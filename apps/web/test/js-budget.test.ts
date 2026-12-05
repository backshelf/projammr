import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

import { jsBudget, pageScriptBytes } from "../src/integrations/js-budget";

const reader = (assets: Record<string, string>) => async (path: string) => {
  const body = assets[path];
  if (body === undefined) throw new Error(`no asset ${path}`);
  return body;
};

describe("pageScriptBytes", () => {
  it("sums inline and external scripts, and returns 0 when no scripts exist", async () => {
    const readAsset = reader({ "/_astro/page.js": "x".repeat(2500) });
    expect(
      await pageScriptBytes(`<main><p>hi</p></main>`, "/", readAsset)
    ).toBe(0);

    const html =
      `<script>abc</script>` +
      `<script type="module" src="/_astro/page.js"></script>` +
      `<script is:inline>de</script>`;
    expect(await pageScriptBytes(html, "/", readAsset)).toBe(3 + 2500 + 2);
  });

  it("follows static imports/re-exports once, breaks cycles, resolves inline modules, and excludes dynamic import()", async () => {
    const entry = `import"./shared.js";`;
    const named = `import{t as e}from"./shared.js";e();`;
    const shared = "y".repeat(1900);
    const sharedAssets = reader({
      "/_astro/entry.js": entry,
      "/_astro/named.js": named,
      "/_astro/shared.js": shared,
    });
    expect(
      await pageScriptBytes(
        `<script type="module" src="/_astro/entry.js"></script>` +
          `<script type="module" src="/_astro/named.js"></script>`,
        "/",
        sharedAssets
      )
    ).toBe(entry.length + named.length + shared.length);

    expect(
      await pageScriptBytes(
        `<script type="module">import"../_astro/shared.js";</script>`,
        "/pricing/index.html",
        sharedAssets
      )
    ).toBe(`import"../_astro/shared.js";`.length + shared.length);

    const a = `export{b}from"./lib/b.js";import"/_astro/a.js";`;
    const b = `import"../c.js";export const b=1;`;
    const c = `import"./a.js";`;
    expect(
      await pageScriptBytes(
        `<script type="module" src="/_astro/a.js"></script>`,
        "/",
        reader({
          "/_astro/a.js": a,
          "/_astro/lib/b.js": b,
          "/_astro/c.js": c,
        })
      )
    ).toBe(a.length + b.length + c.length);

    const lazy = `document.onclick=()=>import("./search.js");`;
    expect(
      await pageScriptBytes(
        `<script type="module" src="/_astro/lazy.js"></script>`,
        "/",
        reader({ "/_astro/lazy.js": lazy })
      )
    ).toBe(lazy.length);
  });
});

describe("jsBudget integration", () => {
  let dir: string;
  const write = async (path: string, body: string) => {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), body);
  };

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "js-budget-"));
    await write("index.html", `<script>let a = 1;</script>`);
    await write(
      "pricing/index.html",
      `<script type="module">import "../_astro/small.js";</script>`
    );
    await write("_astro/small.js", "export const x = 1;");
    await write(
      "docs/guide/index.html",
      `<script>${"x".repeat(10_000)}</script>`
    );
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("exempts nested /docs/ pages and resolves nested marketing pages", async () => {
    const done = jsBudget().hooks["astro:build:done"]!;
    await expect(
      done({
        dir: pathToFileURL(dir),
        pages: [],
        assets: new Map(),
        logger: { info: () => {} } as unknown as Parameters<
          typeof done
        >[0]["logger"],
      })
    ).resolves.toBeUndefined();
  });

  it("strips the configured base path when resolving assets from dist/", async () => {
    const baseDir = await mkdtemp(join(tmpdir(), "js-budget-base-"));
    try {
      await mkdir(join(baseDir, "_astro"), { recursive: true });
      await writeFile(
        join(baseDir, "index.html"),
        `<script type="module" src="/projammr/_astro/app.js"></script>`
      );
      await writeFile(join(baseDir, "_astro/app.js"), "export const x = 1;");

      const integration = jsBudget();
      const configDone = integration.hooks["astro:config:done"]!;
      await configDone({
        config: { base: "/projammr" },
      } as unknown as Parameters<typeof configDone>[0]);

      const done = integration.hooks["astro:build:done"]!;
      await expect(
        done({
          dir: pathToFileURL(baseDir),
          pages: [],
          assets: new Map(),
          logger: { info: () => {} } as unknown as Parameters<
            typeof done
          >[0]["logger"],
        })
      ).resolves.toBeUndefined();
    } finally {
      await rm(baseDir, { recursive: true, force: true });
    }
  });

  it("rejects builds when a marketing page exceeds MARKETING_JS_BUDGET_BYTES", async () => {
    const overDir = await mkdtemp(join(tmpdir(), "js-budget-over-"));
    try {
      await mkdir(join(overDir, "pricing"), { recursive: true });
      await writeFile(
        join(overDir, "pricing/index.html"),
        `<script>${"x".repeat(7_000)}</script>`
      );

      const done = jsBudget().hooks["astro:build:done"]!;
      await expect(
        done({
          dir: pathToFileURL(overDir),
          pages: [],
          assets: new Map(),
          logger: { info: () => {} } as unknown as Parameters<
            typeof done
          >[0]["logger"],
        })
      ).rejects.toThrow(/pricing\/index\.html/);
    } finally {
      await rm(overDir, { recursive: true, force: true });
    }
  });
});
