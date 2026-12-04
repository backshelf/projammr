import { afterEach, describe, expect, it } from "bun:test";

import { parsePeek, resolvePeek, stepPeek, writePeekToUrl } from "./peek-param";

const rows = [{ id: 4 }, { id: 9 }, { id: 12 }];

afterEach(() => {
  window.history.replaceState(null, "", "/");
});

describe("parsePeek", () => {
  it("accepts positive integer ids and rejects blank or malformed values", () => {
    expect(parsePeek("12")).toBe(12);
    for (const bad of [null, "", "   ", "abc", "0", "-3", "1.5"]) {
      expect(parsePeek(bad)).toBeNull();
    }
  });
});

describe("resolvePeek", () => {
  it("finds the open row and stays closed for an absent or off-page stale id", () => {
    expect(resolvePeek(rows, 9)).toEqual({
      row: { id: 9 },
      index: 1,
      total: 3,
    });
    // A page change can leave a stale id in the URL; showing a neighbouring
    // row instead would open something the user never clicked.
    expect(resolvePeek(rows, 99)).toEqual({
      row: null,
      index: -1,
      total: 3,
    });
  });
});

describe("stepPeek", () => {
  it("steps to neighbours and stops at page bounds or when closed", () => {
    expect(stepPeek(rows, 1, -1, { hasMore: false })).toBe(4);
    expect(stepPeek(rows, 1, 1, { hasMore: false })).toBe(12);
    expect(stepPeek(rows, 0, -1, { hasMore: true })).toBeNull();
    expect(stepPeek(rows, 2, 1, { hasMore: false })).toBeNull();
    expect(stepPeek(rows, -1, 1, { hasMore: true })).toBeNull();
  });

  it("signals a load when stepping past the end of a page with more rows available", () => {
    expect(stepPeek(rows, 2, 1, { hasMore: true })).toBe("load");
  });
});

describe("writePeekToUrl", () => {
  it("pushes on open and replaces on close without passing Next.js __NA/_N so useSearchParams stays in sync", () => {
    window.location.href =
      "https://projammr.test/project/1/tracks?sort=title.asc";
    const tree = ["root", { children: [] }];
    window.history.replaceState(
      { __NA: true, __PRIVATE_NEXTJS_INTERNALS_TREE: tree },
      "",
      "/project/1/tracks?sort=title.asc"
    );

    const calls: Array<{
      method: "push" | "replace";
      data: unknown;
      url: string;
    }> = [];
    const syncedSearchParams: string[] = [];
    const origPush = window.history.pushState.bind(window.history);
    const origReplace = window.history.replaceState.bind(window.history);

    const wrap = (
      method: "push" | "replace",
      fn: typeof origPush
    ): typeof window.history.pushState => {
      return function nextPatched(
        data: unknown,
        unused: string,
        url?: string | URL | null
      ) {
        calls.push({ method, data, url: String(url ?? "") });
        const record =
          data && typeof data === "object"
            ? (data as Record<string, unknown>)
            : null;
        if (record?.__NA || record?._N) {
          return fn(data, unused, url);
        }
        const current = (window.history.state ?? {}) as Record<string, unknown>;
        const merged: Record<string, unknown> = record ? { ...record } : {};
        if (current.__NA) merged.__NA = current.__NA;
        if (current.__PRIVATE_NEXTJS_INTERNALS_TREE) {
          merged.__PRIVATE_NEXTJS_INTERNALS_TREE =
            current.__PRIVATE_NEXTJS_INTERNALS_TREE;
        }
        if (url != null) {
          const parsed = new URL(String(url), window.location.origin);
          syncedSearchParams.push(parsed.search.replace(/^\?/, ""));
        }
        return fn(merged, unused, url);
      };
    };

    window.history.pushState = wrap("push", origPush);
    window.history.replaceState = wrap("replace", origReplace);

    try {
      writePeekToUrl(9);
      expect(window.location.pathname + window.location.search).toBe(
        "/project/1/tracks?sort=title.asc&peek=9"
      );

      writePeekToUrl(null);
      expect(window.location.pathname + window.location.search).toBe(
        "/project/1/tracks?sort=title.asc"
      );

      expect(calls).toEqual([
        {
          method: "push",
          data: null,
          url: "/project/1/tracks?sort=title.asc&peek=9",
        },
        {
          method: "replace",
          data: null,
          url: "/project/1/tracks?sort=title.asc",
        },
      ]);
      expect(syncedSearchParams).toEqual([
        "sort=title.asc&peek=9",
        "sort=title.asc",
      ]);
      expect((window.history.state as Record<string, unknown>).__NA).toBe(true);
    } finally {
      window.history.pushState = origPush;
      window.history.replaceState = origReplace;
    }
  });
});
