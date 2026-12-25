import { describe, expect, it } from "bun:test";
import { readdir } from "node:fs/promises";
import { join, relative } from "node:path";

import { isNavLinkActive, PRIMARY_NAV } from "../src/nav";
import { SITE } from "../src/site";

const webRoot = join(import.meta.dir, "..");
const dist = join(webRoot, "dist");

async function marketingHtmlFiles(): Promise<string[]> {
  const entries = await readdir(dist, { recursive: true, withFileTypes: true });
  const candidates = entries
    .filter((entry) => entry.isFile())
    .map((entry) =>
      relative(dist, join(entry.parentPath, entry.name)).replaceAll("\\", "/")
    )
    .filter((file) => file.endsWith(".html") && !file.startsWith("docs/"));

  const pages: string[] = [];
  for (const file of candidates) {
    const html = await Bun.file(join(dist, file)).text();
    if (!/http-equiv="refresh"/i.test(html)) pages.push(file);
  }
  return pages;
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

  it("avoids fixed 12rem overflow in PlanList.astro, collapses at stack:, and exposes labels to screen readers", async () => {
    const source = await Bun.file(
      join(webRoot, "src/components/marketing/PlanList.astro")
    ).text();
    expect(source).toContain("minmax(12rem,auto)");
    expect(source).toContain("stack:grid-cols-2");
    expect(source).not.toContain("_12rem]");
    expect(source).toContain("sr-only text-ink-soft stack:not-sr-only");
    expect(source).not.toContain("hidden text-ink-soft stack:block");
  });

  it("ThemeScript degrades cleanly when localStorage throws (web-e2e-and-infra-03 / UI-28)", async () => {
    const html = await Bun.file(join(dist, "index.html")).text();
    const scriptMatch = html.match(
      /<script\b[^>]*>([\s\S]*?prefers-color-scheme: dark[\s\S]*?)<\/script>/
    );
    expect(scriptMatch?.[1]).toBeDefined();

    // Run the emitted inline ThemeScript body under a throwing localStorage stub.
    const classes = new Set<string>();
    const dataset: Record<string, string> = {};
    const listeners = new Map<string, (event: unknown) => void>();
    const documentStub = {
      documentElement: {
        classList: {
          toggle: (name: string, force?: boolean) => {
            if (force === undefined) {
              if (classes.has(name)) classes.delete(name);
              else classes.add(name);
            } else if (force) {
              classes.add(name);
            } else {
              classes.delete(name);
            }
          },
          contains: (name: string) => classes.has(name),
        },
        dataset,
      },
      addEventListener: (type: string, fn: (event: unknown) => void) => {
        listeners.set(type, fn);
      },
    };
    const throwingStorage = {
      getItem: () => {
        throw new Error("SecurityError: storage disabled");
      },
      setItem: () => {
        throw new Error("SecurityError: storage disabled");
      },
    };
    const matchMediaStub = () => ({
      matches: true,
      addEventListener: () => {},
    });

    const run = new Function(
      "document",
      "localStorage",
      "matchMedia",
      scriptMatch![1]!
    );
    expect(() =>
      run(documentStub, throwingStorage, matchMediaStub)
    ).not.toThrow();
    expect(classes.has("dark")).toBe(true);
    expect(dataset.theme).toBe("dark");

    const onClick = listeners.get("click");
    expect(onClick).toBeDefined();
    expect(() => onClick!({ target: { closest: () => ({}) } })).not.toThrow();
    expect(classes.has("dark")).toBe(false);
    expect(dataset.theme).toBe("light");
  });

  it("ThemeToggle emits aria-label='Dark theme' with aria-pressed and ThemeScript syncs only aria-pressed", async () => {
    const html = await Bun.file(join(dist, "index.html")).text();
    expect(html).toMatch(
      /<button\b[^>]*data-theme-toggle[^>]*aria-pressed="false"[^>]*aria-label="Dark theme"/i
    );

    const scriptMatch = html.match(
      /<script\b[^>]*>([\s\S]*?prefers-color-scheme: dark[\s\S]*?)<\/script>/
    );
    expect(scriptMatch?.[1]).toBeDefined();

    const classes = new Set<string>();
    const dataset: Record<string, string> = {};
    const listeners = new Map<string, (event?: unknown) => void>();
    const attrs = [new Map<string, string>(), new Map<string, string>()];
    const buttons = attrs.map((map) => ({
      setAttribute: (name: string, value: string) => map.set(name, value),
    }));
    let domReady = false;
    const documentStub = {
      documentElement: {
        classList: {
          toggle: (name: string, force?: boolean) => {
            if (force === undefined) {
              if (classes.has(name)) classes.delete(name);
              else classes.add(name);
            } else if (force) {
              classes.add(name);
            } else {
              classes.delete(name);
            }
          },
          contains: (name: string) => classes.has(name),
        },
        dataset,
      },
      querySelectorAll: (selector: string) =>
        domReady && selector === "[data-theme-toggle]" ? buttons : [],
      addEventListener: (type: string, fn: (event?: unknown) => void) => {
        listeners.set(type, fn);
      },
    };
    const storageMap = new Map<string, string>();
    const storageStub = {
      getItem: (key: string) => storageMap.get(key) ?? null,
      setItem: (key: string, value: string) => storageMap.set(key, value),
    };
    const matchMediaStub = () => ({
      matches: true,
      addEventListener: () => {},
    });

    const run = new Function(
      "document",
      "localStorage",
      "matchMedia",
      scriptMatch![1]!
    );
    run(documentStub, storageStub, matchMediaStub);

    // Before DOMContentLoaded, buttons are not yet in the DOM; DOMContentLoaded syncs them.
    domReady = true;
    listeners.get("DOMContentLoaded")?.();
    for (const map of attrs) {
      expect(map.get("aria-pressed")).toBe("true");
      expect(map.has("aria-label")).toBe(false);
    }

    // Clicking a toggle flips to light and updates only aria-pressed on all toggle buttons.
    listeners.get("click")?.({ target: { closest: () => buttons[0] } });
    for (const map of attrs) {
      expect(map.get("aria-pressed")).toBe("false");
      expect(map.has("aria-label")).toBe(false);
    }

    // Clicking again flips back to dark without mutating aria-label.
    listeners.get("click")?.({ target: { closest: () => buttons[0] } });
    for (const map of attrs) {
      expect(map.get("aria-pressed")).toBe("true");
      expect(map.has("aria-label")).toBe(false);
    }
  });

  it("EnvReference emits clickable # anchor links with AA contrast and /ai/ documents dit's opt-in LLM (UI-28)", async () => {
    const configHtml = await Bun.file(
      join(dist, "docs/self-hosting/configuration/index.html")
    ).text();
    const dtIds = [...configHtml.matchAll(/<dt\b[^>]*id="([^"]+)"/g)].map(
      (match) => match[1]!
    );
    expect(dtIds.length).toBeGreaterThan(5);
    for (const id of dtIds) {
      expect(configHtml, `missing #${id} anchor link`).toContain(
        `href="#${id}"`
      );
    }

    const envRefSource = await Bun.file(
      join(webRoot, "src/components/docs/EnvReference.astro")
    ).text();
    expect(envRefSource).not.toContain("opacity-60");
    expect(envRefSource).toContain("text-ink-soft");

    const aiHtml = await Bun.file(join(dist, "ai/index.html")).text();
    expect(aiHtml).toContain("OpenAI-compatible LLM");
    expect(aiHtml).toContain("off by default");
  });

  it("stacks StackDiagram into a single column under phone: and keeps desktop 3-column layout", async () => {
    for (const page of [
      "pricing/index.html",
      "docs/self-hosting/stack/index.html",
    ]) {
      const html = await Bun.file(join(dist, page)).text();
      expect(html, page).toContain("phone:grid-cols-1");
      expect(html, page).toContain("phone:col-span-1");
    }
  });

  it("separates SiteHeader utility icons and expands SiteFooter and EnvReference touch targets on coarse pointers", async () => {
    const homeHtml = await Bun.file(join(dist, "index.html")).text();
    expect(homeHtml).toContain("coarse:gap-4");
    expect(homeHtml).toContain("coarse:min-h-11");

    const footerSource = await Bun.file(
      join(webRoot, "src/components/chrome/SiteFooter.astro")
    ).text();
    expect(footerSource).toContain("coarse:min-h-11");

    const configHtml = await Bun.file(
      join(dist, "docs/self-hosting/configuration/index.html")
    ).text();
    expect(configHtml).toMatch(
      /<a\b[^>]*aria-label="Link to [^"]+"[^>]*coarse:min-h-11/
    );
  });

  it("wraps Starlight primary navigation links in SocialIcons.astro", async () => {
    const docsHtml = await Bun.file(
      join(dist, "docs/self-hosting/stack/index.html")
    ).text();
    expect(docsHtml).toMatch(
      /<nav\b[^>]*aria-label="Primary"[^>]*class="[^"]*\bflex-wrap\b/
    );
  });

  it("hides .band__light--relight by default and shows it only under @variant fine", async () => {
    const css = await Bun.file(join(webRoot, "src/styles/site.css")).text();
    expect(css).toMatch(/\.band__light--relight\s*\{[^}]*display:\s*none;/);
    expect(css).toMatch(
      /@variant\s+fine\s*\{[\s\S]*?\.band__light--relight\s*\{[^}]*display:\s*block;/
    );
  });

  it("AmbientMotionToggle renders on marketing pages and ThemeScript restores, toggles, and degrades when storage throws", async () => {
    const html = await Bun.file(join(dist, "index.html")).text();
    expect(html).toMatch(
      /<button\b[^>]*data-ambient-toggle[^>]*aria-pressed="false"[^>]*aria-label="Pause ambient motion"/i
    );

    const scriptMatch = html.match(
      /<script\b[^>]*>([\s\S]*?prefers-color-scheme: dark[\s\S]*?)<\/script>/
    );
    expect(scriptMatch?.[1]).toBeDefined();

    const makeEnv = (storage: {
      getItem: (key: string) => string | null;
      setItem: (key: string, value: string) => void;
    }) => {
      const classes = new Set<string>();
      const dataset: Record<string, string> = {};
      const listeners = new Map<string, (event?: unknown) => void>();
      const ambientAttrs = new Map<string, string>();
      const ambientButton = {
        setAttribute: (name: string, value: string) =>
          ambientAttrs.set(name, value),
      };
      const documentStub = {
        documentElement: {
          classList: {
            toggle: (name: string, force?: boolean) => {
              if (force) classes.add(name);
              else classes.delete(name);
            },
            contains: (name: string) => classes.has(name),
          },
          dataset,
        },
        querySelectorAll: (selector: string) =>
          selector === "[data-ambient-toggle]" ? [ambientButton] : [],
        addEventListener: (type: string, fn: (event?: unknown) => void) => {
          listeners.set(type, fn);
        },
      };
      const matchMediaStub = () => ({
        matches: false,
        addEventListener: () => {},
      });
      new Function("document", "localStorage", "matchMedia", scriptMatch![1]!)(
        documentStub,
        storage,
        matchMediaStub
      );
      return { dataset, listeners, ambientAttrs, ambientButton };
    };

    // Stored "off" applies data-ambient="off" before first paint and syncs aria-pressed.
    const store = new Map<string, string>([["projammr-ambient", "off"]]);
    const persisted = makeEnv({
      getItem: (key) => store.get(key) ?? null,
      setItem: (key, value) => store.set(key, value),
    });
    expect(persisted.dataset.ambient).toBe("off");
    persisted.listeners.get("DOMContentLoaded")?.();
    expect(persisted.ambientAttrs.get("aria-pressed")).toBe("true");
    expect(persisted.ambientAttrs.get("title")).toBe("Resume ambient motion");

    // Clicking [data-ambient-toggle] resumes motion and persists "on".
    persisted.listeners.get("click")?.({
      target: {
        closest: (sel: string) =>
          sel === "[data-ambient-toggle]" ? persisted.ambientButton : null,
      },
    });
    expect(persisted.dataset.ambient).toBeUndefined();
    expect(store.get("projammr-ambient")).toBe("on");
    expect(persisted.ambientAttrs.get("aria-pressed")).toBe("false");

    // Throwing localStorage still allows toggling ambient motion in-memory.
    const blocked = makeEnv({
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {
        throw new Error("SecurityError");
      },
    });
    expect(blocked.dataset.ambient).toBeUndefined();
    expect(() =>
      blocked.listeners.get("click")?.({
        target: {
          closest: (sel: string) =>
            sel === "[data-ambient-toggle]" ? blocked.ambientButton : null,
        },
      })
    ).not.toThrow();
    expect(blocked.dataset.ambient).toBe("off");
    expect(blocked.ambientAttrs.get("aria-pressed")).toBe("true");
  });
});
