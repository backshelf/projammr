import { afterEach, describe, expect, it, spyOn } from "bun:test";
import { shallowUrl } from "./shallow-url";

afterEach(() => {
  window.history.replaceState(null, "", "/");
});

/**
 * Installs a Next.js AppRouter-style history patch that:
 * - bails out of syncing URLs whenever `data.__NA || data._N` is truthy
 * - otherwise copies Next's internal keys from current `window.history.state`
 *   onto `data` and records synced URLs.
 */
function installNextHistoryPatch() {
  const origPush = window.history.pushState.bind(window.history);
  const origReplace = window.history.replaceState.bind(window.history);
  const syncedUrls: string[] = [];
  const rawPassedData: unknown[] = [];

  const copyNextInternal = (data: unknown) => {
    const record: Record<string, unknown> =
      data && typeof data === "object"
        ? { ...(data as Record<string, unknown>) }
        : {};
    const current = (window.history.state ?? {}) as Record<string, unknown>;
    if (current.__NA) record.__NA = current.__NA;
    if (current.__PRIVATE_NEXTJS_INTERNALS_TREE) {
      record.__PRIVATE_NEXTJS_INTERNALS_TREE =
        current.__PRIVATE_NEXTJS_INTERNALS_TREE;
    }
    return record;
  };

  window.history.pushState = function nextPushState(
    data: unknown,
    unused: string,
    url?: string | URL | null
  ) {
    rawPassedData.push(data);
    const record =
      data && typeof data === "object"
        ? (data as Record<string, unknown>)
        : null;
    if (record?.__NA || record?._N) {
      return origPush(data, unused, url);
    }
    const merged = copyNextInternal(data);
    if (url) syncedUrls.push(String(url));
    return origPush(merged, unused, url);
  };

  window.history.replaceState = function nextReplaceState(
    data: unknown,
    unused: string,
    url?: string | URL | null
  ) {
    rawPassedData.push(data);
    const record =
      data && typeof data === "object"
        ? (data as Record<string, unknown>)
        : null;
    if (record?.__NA || record?._N) {
      return origReplace(data, unused, url);
    }
    const merged = copyNextInternal(data);
    if (url) syncedUrls.push(String(url));
    return origReplace(merged, unused, url);
  };

  return {
    syncedUrls,
    rawPassedData,
    restore() {
      window.history.pushState = origPush;
      window.history.replaceState = origReplace;
    },
  };
}

describe("shallowUrl", () => {
  it("passes null when no app state exists and syncs URL through Next's patched history", () => {
    window.location.href = "https://projammr.test/project/5/tracks";
    const tree = ["root", { children: [] }];
    window.history.replaceState(
      { __NA: true, __PRIVATE_NEXTJS_INTERNALS_TREE: tree },
      "",
      "/project/5/tracks"
    );

    const patch = installNextHistoryPatch();
    try {
      shallowUrl.replace("/project/5/tracks?sort=title.asc");
      shallowUrl.push("/project/5/tracks?sort=title.asc&peek=9");

      expect(patch.rawPassedData).toEqual([null, null]);
      expect(patch.syncedUrls).toEqual([
        "/project/5/tracks?sort=title.asc",
        "/project/5/tracks?sort=title.asc&peek=9",
      ]);
      expect(window.location.pathname + window.location.search).toBe(
        "/project/5/tracks?sort=title.asc&peek=9"
      );
      expect(window.history.state).toEqual({
        __NA: true,
        __PRIVATE_NEXTJS_INTERNALS_TREE: tree,
      });
    } finally {
      patch.restore();
    }
  });

  it("preserves namespaced app state on replace without leaking Next private keys", () => {
    window.location.href = "https://projammr.test/project/5/track/10";
    const tree = ["root", { children: [] }];
    window.history.replaceState(
      {
        __NA: true,
        _N: true,
        __PRIVATE_NEXTJS_INTERNALS_TREE: tree,
        __pj: { entry: "entry-42" },
      },
      "",
      "/project/5/track/10"
    );

    const patch = installNextHistoryPatch();
    try {
      shallowUrl.replace("/project/5/track/10?studio=overview");

      expect(patch.rawPassedData).toEqual([{ __pj: { entry: "entry-42" } }]);
      expect(patch.syncedUrls).toEqual(["/project/5/track/10?studio=overview"]);
      expect(shallowUrl.readState()).toEqual({ entry: "entry-42" });
      expect((window.history.state as Record<string, unknown>).__NA).toBe(true);
      expect(
        (window.history.state as Record<string, unknown>)
          .__PRIVATE_NEXTJS_INTERNALS_TREE
      ).toEqual(tree);
    } finally {
      patch.restore();
    }
  });

  it("does not carry prior app state on push unless explicitly supplied", () => {
    window.location.href = "https://projammr.test/page";
    shallowUrl.patchState({ entry: "e1", dismiss: 7 });
    expect(shallowUrl.readState()).toEqual({ entry: "e1", dismiss: 7 });

    shallowUrl.push("/page?view=board");
    expect(shallowUrl.readState()).toEqual({});
    expect(window.history.state).toBeNull();

    shallowUrl.push("/page?view=board", { entry: "e1", dismiss: 8 });
    expect(shallowUrl.readState()).toEqual({ entry: "e1", dismiss: 8 });
  });

  it("patches and clears app state in place without passing a URL", () => {
    window.location.href = "https://projammr.test/page?keep=1";
    const replaceSpy = spyOn(window.history, "replaceState");
    try {
      shallowUrl.patchState({ entry: "e1", dismiss: 3 });
      expect(replaceSpy).toHaveBeenLastCalledWith(
        { __pj: { entry: "e1", dismiss: 3 } },
        ""
      );

      shallowUrl.patchState({ dismiss: undefined });
      expect(replaceSpy).toHaveBeenLastCalledWith(
        { __pj: { entry: "e1" } },
        ""
      );
      expect(shallowUrl.readState()).toEqual({ entry: "e1" });

      shallowUrl.patchState({ entry: undefined });
      expect(replaceSpy).toHaveBeenLastCalledWith(null, "");
      expect(shallowUrl.readState()).toEqual({});
      expect(window.location.pathname + window.location.search).toBe(
        "/page?keep=1"
      );
    } finally {
      replaceSpy.mockRestore();
    }
  });
});
