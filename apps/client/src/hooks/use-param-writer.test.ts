import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, mock, spyOn } from "bun:test";

let currentSearch = "";
const routerReplace = mock();

mock.module("next/navigation", () => ({
  useRouter: () => ({ replace: routerReplace }),
  usePathname: () => "/project/5/track/10",
  useSearchParams: () => new URLSearchParams(currentSearch),
}));

const { useParamWriter } = await import("./use-param-writer");

afterEach(() => {
  currentSearch = "";
  routerReplace.mockClear();
  window.history.replaceState(null, "", "/");
});

describe("useParamWriter", () => {
  it("navigates via router.replace by default", () => {
    currentSearch = "studio=overview&keep=1";
    const replaceStateSpy = spyOn(window.history, "replaceState");
    try {
      const { result } = renderHook(() => useParamWriter());
      act(() => {
        result.current.write({ studio: "history", keep: null });
      });

      expect(routerReplace).toHaveBeenCalledWith(
        "/project/5/track/10?studio=history",
        { scroll: false }
      );
      expect(replaceStateSpy).not.toHaveBeenCalled();
    } finally {
      replaceStateSpy.mockRestore();
    }
  });

  it("updates URL via window.history.replaceState without router.replace when shallow", () => {
    currentSearch = "studio=overview&session=812";
    const replaceStateSpy = spyOn(window.history, "replaceState");
    try {
      const { result } = renderHook(() => useParamWriter({ shallow: true }));
      act(() => {
        result.current.write({ studio: "gear", from: null });
      });

      expect(replaceStateSpy).toHaveBeenCalledWith(
        null,
        "",
        "/project/5/track/10?studio=gear&session=812"
      );
      expect(routerReplace).not.toHaveBeenCalled();
    } finally {
      replaceStateSpy.mockRestore();
    }
  });

  it("drops the query string when all parameters are cleared", () => {
    currentSearch = "studio=overview";
    const replaceStateSpy = spyOn(window.history, "replaceState");
    try {
      const { result } = renderHook(() => useParamWriter({ shallow: true }));
      act(() => {
        result.current.write({ studio: null });
      });

      expect(replaceStateSpy).toHaveBeenCalledWith(
        null,
        "",
        "/project/5/track/10"
      );
    } finally {
      replaceStateSpy.mockRestore();
    }
  });

  it("omits Next.js router sentinels so Next.js syncs useSearchParams while keeping app history state", () => {
    window.location.href = "https://projammr.test/project/5/track/10";
    const tree = ["root", { children: [] }];
    window.history.replaceState(
      {
        __NA: true,
        __PRIVATE_NEXTJS_INTERNALS_TREE: tree,
        __pj: { entry: "entry-42" },
      },
      "",
      "/project/5/track/10"
    );

    const syncedUrls: string[] = [];
    const passedStates: unknown[] = [];
    const origReplaceState = window.history.replaceState.bind(window.history);
    // Mirrors Next.js AppRouter's patched window.history.replaceState:
    // bails out when __NA or _N is set on `data`, otherwise copies internal
    // Next keys from current history.state and syncs useSearchParams().
    window.history.replaceState = function nextPatchedReplaceState(
      data: unknown,
      unused: string,
      url?: string | URL | null
    ) {
      passedStates.push(data);
      const record =
        data && typeof data === "object"
          ? (data as Record<string, unknown>)
          : null;
      if (record?.__NA || record?._N) {
        return origReplaceState(data, unused, url);
      }
      const current = (window.history.state ?? {}) as Record<string, unknown>;
      const merged: Record<string, unknown> = record ? { ...record } : {};
      if (current.__NA) merged.__NA = current.__NA;
      if (current.__PRIVATE_NEXTJS_INTERNALS_TREE) {
        merged.__PRIVATE_NEXTJS_INTERNALS_TREE =
          current.__PRIVATE_NEXTJS_INTERNALS_TREE;
      }
      if (url != null) syncedUrls.push(String(url));
      return origReplaceState(merged, unused, url);
    };

    try {
      const { result } = renderHook(() => useParamWriter({ shallow: true }));
      act(() => {
        result.current.write({ studio: "overview", session: "812" });
      });

      expect(passedStates).toEqual([{ __pj: { entry: "entry-42" } }]);
      expect(syncedUrls).toEqual([
        "/project/5/track/10?studio=overview&session=812",
      ]);
      expect(window.location.pathname + window.location.search).toBe(
        "/project/5/track/10?studio=overview&session=812"
      );
      expect(window.history.state).toEqual({
        __NA: true,
        __PRIVATE_NEXTJS_INTERNALS_TREE: tree,
        __pj: { entry: "entry-42" },
      });
      expect(routerReplace).not.toHaveBeenCalled();
    } finally {
      window.history.replaceState = origReplaceState;
    }
  });
});
