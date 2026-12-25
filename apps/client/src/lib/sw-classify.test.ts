import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  classify,
  extractOfflineStaticAssets,
  IMAGE_CACHE,
  IMAGE_CACHE_LIMIT,
  OFFLINE_URL,
  scriptFreeHtml,
  SHARE_TARGET_CACHE,
  SHARE_TARGET_META_KEY,
  SHARE_TARGET_PATH,
  SHELL_CACHE,
  shellKey,
  STATIC_CACHE,
} from "./sw-classify";

const ORIGIN = "https://projammr.test";

function ask(
  path: string,
  init: {
    method?: string;
    headers?: Record<string, string>;
    mode?: string;
  } = {}
) {
  return classify(new URL(path, ORIGIN), {
    method: init.method ?? "GET",
    headers: new Headers(init.headers),
    mode: init.mode,
  });
}

describe("classify and shellKey", () => {
  it("never caches API, RSC, server actions, mutations, share routes, byte ranges, audio, or the DSP worklet", () => {
    const uncached = [
      ask("/media/assets/take-3.mp3"),
      ask("/media/assets/photo.png"),
      ask("/media/assets/photo.png?w=256", { headers: { range: "bytes=0-" } }),
      ask("/media/images/cover.png", { headers: { range: "bytes=0-" } }),
      ask("/project/1", { headers: { rsc: "1" }, mode: "navigate" }),
      ask("/project/1?_rsc=abc12", { mode: "navigate" }),
      ask("/project/1", { method: "POST", headers: { "next-action": "a1b2" } }),
      ask("/api/projects/1/tracks"),
      ask("/share/tok/stream"),
      ask("/share/tok", { mode: "navigate" }),
      ask("/", { method: "POST" }),
      ask("/dsp-processor.js?v=1"),
    ];
    for (const result of uncached) {
      expect(result).toEqual({ strategy: "network-only" });
    }
  });

  it("assigns cache-first to immutable build assets, SWR to artwork/brand icons/manifest, and network-first to navigations", () => {
    expect(ask("/_next/static/chunks/a.js")).toEqual({
      strategy: "cache-first",
      cache: STATIC_CACHE,
    });
    expect(ask("/media/images/cover.png?w=256")).toEqual({
      strategy: "swr",
      cache: IMAGE_CACHE,
    });
    expect(ask("/media/assets/photo.png?w=256")).toEqual({
      strategy: "swr",
      cache: IMAGE_CACHE,
    });
    for (const path of [
      "/icon/default",
      "/apple-icon",
      "/manifest.webmanifest",
    ]) {
      expect(ask(path)).toEqual({ strategy: "swr", cache: SHELL_CACHE });
    }
    expect(ask("/project/1", { mode: "navigate" })).toEqual({
      strategy: "network-first",
      cache: SHELL_CACHE,
    });
    expect(shellKey(new URL("/apple-icon?6357e1d1ac179353", ORIGIN))).toBe(
      "/apple-icon"
    );
  });
});

/**
 * `public/sw.js` is a classic worker script: it cannot import this module, so
 * it repeats the rule set. These assertions hold the two equal.
 */
describe("public/sw.js parity", () => {
  const moduleSource = readFileSync(
    join(import.meta.dir, "sw-classify.ts"),
    "utf8"
  ).replaceAll("\r\n", "\n");
  const workerSource = readFileSync(
    join(import.meta.dir, "../../public/sw.js"),
    "utf8"
  ).replaceAll("\r\n", "\n");

  it("mirrors classify, shellKey, and cache constants verbatim", () => {
    const classifyBody = /\): Classified \{\n(.*?)\n\}\n/s.exec(
      moduleSource
    )?.[1];
    const shellKeyBody = /shellKey\(url: URL\): string \{\n(.*?)\n\}\n/s.exec(
      moduleSource
    )?.[1];

    expect(classifyBody).toBeTruthy();
    expect(shellKeyBody).toBeTruthy();
    expect(workerSource).toContain(
      `function classify(url, request) {\n${classifyBody}\n}`
    );
    expect(workerSource).toContain(
      `function shellKey(url) {\n${shellKeyBody}\n}`
    );

    for (const [name, value] of [
      ["STATIC_CACHE", STATIC_CACHE],
      ["IMAGE_CACHE", IMAGE_CACHE],
      ["SHELL_CACHE", SHELL_CACHE],
      ["OFFLINE_URL", OFFLINE_URL],
    ] as const) {
      expect(workerSource).toContain(`const ${name} = "${value}";`);
    }
    expect(workerSource).toContain(
      `const IMAGE_CACHE_LIMIT = ${IMAGE_CACHE_LIMIT};`
    );
  });

  it("extracts unique static CSS and font assets from offline HTML", () => {
    const html = `
      <link rel="stylesheet" href="/_next/static/css/app.css" />
      <link rel="preload" href="/_next/static/media/font.woff2" as="font" />
      <link rel="preload" href="/_next/static/media/font.woff2" as="font" />
      <script src="/_next/static/chunks/main.js"></script>
    `;
    expect(extractOfflineStaticAssets(html)).toEqual([
      "/_next/static/css/app.css",
      "/_next/static/media/font.woff2",
    ]);
  });

  it("keeps the offline page without the framework's script files, its inline scripts and headers intact", async () => {
    const bodyOf =
      /scriptFreeHtml\(html: string\): string \{\n(.*?)\n\}\n/s.exec(
        moduleSource
      )?.[1];
    expect(bodyOf).toBeTruthy();
    expect(workerSource).toContain(
      `function scriptFreeHtml(html) {\n${bodyOf}\n}`
    );

    const page = [
      '<link rel="stylesheet" href="/_next/static/css/app.css"/>',
      '<link rel="preload" as="script" href="/_next/static/chunks/a.js"/>',
      '<script src="/_next/static/chunks/main.js" async=""></script>',
      '<script>document.documentElement.classList.add("dark")</script>',
      "<h1>You're offline</h1>",
      '<script src="/_next/static/chunks/b.js" id="_R_" async=""></script>',
    ].join("");
    const kept = [
      '<link rel="stylesheet" href="/_next/static/css/app.css"/>',
      '<script>document.documentElement.classList.add("dark")</script>',
      "<h1>You're offline</h1>",
    ].join("");
    expect(scriptFreeHtml(page)).toBe(kept);

    const stored = new Map<string, Response>();
    const listeners = new Map<string, (event: unknown) => void>();
    const cache = {
      put: async (key: string, response: Response) => {
        stored.set(key, response);
      },
      add: async () => {},
    };
    new Function("self", "caches", "fetch", "Request", workerSource)(
      {
        location: { origin: ORIGIN },
        addEventListener: (type: string, fn: (event: unknown) => void) =>
          listeners.set(type, fn),
      },
      { open: async () => cache },
      async () =>
        new Response(page, {
          headers: {
            "content-security-policy": "script-src 'sha256-x'",
            "content-encoding": "gzip",
          },
        }),
      class {}
    );
    let installed: Promise<unknown> | undefined;
    listeners.get("install")!({
      waitUntil: (work: Promise<unknown>) => {
        installed = work;
      },
    });
    await installed;

    const offline = stored.get(OFFLINE_URL)!;
    expect(await offline.text()).toBe(kept);
    expect(offline.headers.get("content-security-policy")).toBe(
      "script-src 'sha256-x'"
    );
    expect(offline.headers.has("content-encoding")).toBe(false);
  });

  it("precaches /icon/small and the offline page without cookies", () => {
    expect(workerSource).toContain('"/icon/small"');
    expect(workerSource).toMatch(
      /new Request\(OFFLINE_URL, \{[^}]*credentials: "omit"/
    );
  });

  it("mirrors share-target constants, SKIP_WAITING handling, and POST share-target redirect", () => {
    for (const [name, value] of [
      ["SHARE_TARGET_CACHE", SHARE_TARGET_CACHE],
      ["SHARE_TARGET_PATH", SHARE_TARGET_PATH],
      ["SHARE_TARGET_META_KEY", SHARE_TARGET_META_KEY],
    ] as const) {
      expect(workerSource).toContain(`const ${name} = "${value}";`);
    }
    const extractBody =
      /extractOfflineStaticAssets\(html: string\): string\[\] \{\n(.*?)\n\}\n/s.exec(
        moduleSource
      )?.[1];
    expect(extractBody).toBeTruthy();
    expect(workerSource).toContain(
      `function extractOfflineStaticAssets(html) {\n${extractBody}\n}`
    );
    expect(workerSource).toContain('event.data?.type === "SKIP_WAITING"');
    expect(workerSource).toContain("self.skipWaiting()");
    expect(workerSource).toContain(
      "Response.redirect(`${SHARE_TARGET_PATH}?shared=1`, 303)"
    );
  });

  it("evicts cached private artwork on 403 and drops IMAGE_CACHE on 401 during SWR revalidation", async () => {
    const stores = new Map<string, Map<string, Response>>();
    const keyOf = (key: Request | string) =>
      typeof key === "string" ? key : key.url;

    const fakeCaches = {
      open: async (name: string) => {
        let store = stores.get(name);
        if (!store) {
          store = new Map();
          stores.set(name, store);
        }
        return {
          match: async (k: Request | string) => store.get(keyOf(k)),
          put: async (k: Request | string, res: Response) => {
            store.set(keyOf(k), res);
          },
          delete: async (k: Request | string) => store.delete(keyOf(k)),
          keys: async () => Array.from(store.keys()),
        };
      },
      delete: async (name: string) => stores.delete(name),
      keys: async () => Array.from(stores.keys()),
      match: async () => undefined,
    };

    const listeners = new Map<string, (event: unknown) => void>();
    const fakeSelf = {
      location: { origin: ORIGIN },
      addEventListener: (type: string, fn: (event: unknown) => void) => {
        listeners.set(type, fn);
      },
      skipWaiting: () => {},
    };

    let fetchResponse = new Response("ok", { status: 200 });
    const fakeFetch = async () => fetchResponse;

    const loadWorker = new Function("self", "caches", "fetch", workerSource);
    loadWorker(fakeSelf, fakeCaches, fakeFetch);

    const onFetch = listeners.get("fetch")!;
    const coverA = new Request(`${ORIGIN}/media/images/cover-a.png`);
    const coverB = new Request(`${ORIGIN}/media/images/cover-b.png`);

    const imageCache = await fakeCaches.open(IMAGE_CACHE);
    await imageCache.put(coverA, new Response("cached-a", { status: 200 }));
    await imageCache.put(coverB, new Response("cached-b", { status: 200 }));

    const dispatchFetch = async (request: Request) => {
      let responsePromise: Promise<Response> | undefined;
      const bgTasks: Promise<unknown>[] = [];
      onFetch({
        request,
        respondWith: (p: Promise<Response>) => {
          responsePromise = p;
        },
        waitUntil: (p: Promise<unknown>) => {
          bgTasks.push(p);
        },
      });
      const response = await responsePromise!;
      await Promise.all(bgTasks);
      return response;
    };

    // 403 evicts only the denied cover and does not re-cache the 403.
    fetchResponse = new Response("forbidden", { status: 403 });
    await dispatchFetch(coverA);
    expect(await imageCache.match(coverA)).toBeUndefined();
    expect(await imageCache.match(coverB)).toBeDefined();

    // 401 evicts the entry and purges the entire IMAGE_CACHE.
    fetchResponse = new Response("unauthorized", { status: 401 });
    await dispatchFetch(coverB);
    expect(stores.has(IMAGE_CACHE)).toBe(false);
  });

  it("preserves cached images below/at IMAGE_CACHE_LIMIT and evicts only oldest overflow entries above it", async () => {
    const stores = new Map<string, Map<string, Response>>();
    const keyOf = (key: Request | string) =>
      typeof key === "string" ? key : key.url;

    const fakeCaches = {
      open: async (name: string) => {
        let store = stores.get(name);
        if (!store) {
          store = new Map();
          stores.set(name, store);
        }
        return {
          match: async (k: Request | string) => store.get(keyOf(k)),
          put: async (k: Request | string, res: Response) => {
            store.set(keyOf(k), res);
          },
          delete: async (k: Request | string) => store.delete(keyOf(k)),
          keys: async () => Array.from(store.keys()),
        };
      },
      delete: async (name: string) => stores.delete(name),
      keys: async () => Array.from(stores.keys()),
      match: async () => undefined,
    };

    const listeners = new Map<string, (event: unknown) => void>();
    const fakeSelf = {
      location: { origin: ORIGIN },
      addEventListener: (type: string, fn: (event: unknown) => void) => {
        listeners.set(type, fn);
      },
      skipWaiting: () => {},
    };

    const makeBasicOk = () => {
      const res = new Response("img", { status: 200 });
      Object.defineProperty(res, "type", { value: "basic" });
      return res;
    };
    const fakeFetch = async () => makeBasicOk();

    const loadWorker = new Function("self", "caches", "fetch", workerSource);
    loadWorker(fakeSelf, fakeCaches, fakeFetch);

    const onFetch = listeners.get("fetch")!;
    const dispatchFetch = async (request: Request) => {
      let responsePromise: Promise<Response> | undefined;
      const bgTasks: Promise<unknown>[] = [];
      onFetch({
        request,
        respondWith: (p: Promise<Response>) => {
          responsePromise = p;
        },
        waitUntil: (p: Promise<unknown>) => {
          bgTasks.push(p);
        },
      });
      const response = await responsePromise!;
      await Promise.all(bgTasks);
      return response;
    };

    const imageCache = await fakeCaches.open(IMAGE_CACHE);
    for (let i = 0; i < 150; i++) {
      await imageCache.put(`${ORIGIN}/media/images/${i}.png`, makeBasicOk());
    }

    // Below IMAGE_CACHE_LIMIT (151 <= 200): trim must delete 0 entries.
    await dispatchFetch(new Request(`${ORIGIN}/media/images/150.png`));
    expect((await imageCache.keys()).length).toBe(151);

    // Fill to exact limit (200): trim must keep all 200 entries.
    for (let i = 151; i < IMAGE_CACHE_LIMIT; i++) {
      await imageCache.put(`${ORIGIN}/media/images/${i}.png`, makeBasicOk());
    }
    await dispatchFetch(new Request(`${ORIGIN}/media/images/0.png`));
    expect((await imageCache.keys()).length).toBe(IMAGE_CACHE_LIMIT);

    // Push 2 over limit (202): trim must evict only the 2 oldest entries.
    await imageCache.put(`${ORIGIN}/media/images/extra-1.png`, makeBasicOk());
    await dispatchFetch(new Request(`${ORIGIN}/media/images/extra-2.png`));
    const remaining = await imageCache.keys();
    expect(remaining.length).toBe(IMAGE_CACHE_LIMIT);
    expect(remaining).not.toContain(`${ORIGIN}/media/images/0.png`);
    expect(remaining).not.toContain(`${ORIGIN}/media/images/1.png`);
    expect(remaining).toContain(`${ORIGIN}/media/images/extra-2.png`);
  });
});
