import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  jest,
  mock,
  spyOn,
} from "bun:test";
import { act, cleanup, renderHook } from "@testing-library/react";

const PATHNAME = "/project/1/tracks";
let syncedSearch = "";
const router = {
  push: mock(),
  replace: mock(),
  refresh: mock(),
  prefetch: mock(),
};

const useSearchParamsMock = mock(() => new URLSearchParams(syncedSearch));

mock.module("next/navigation", () => ({
  useRouter: mock(() => router),
  usePathname: mock(() => PATHNAME),
  useSearchParams: useSearchParamsMock,
}));

const { useTableUrlState } = await import("./use-table-url-state");

type Options = { navigate?: boolean; emptyQuery?: string };

const setOrigin = () =>
  (
    window as unknown as { happyDOM: { setURL(url: string): void } }
  ).happyDOM.setURL("http://localhost/");

const nativeReplaceState = window.history.replaceState.bind(window.history);
const setLocation = (search: string) =>
  nativeReplaceState(null, "", `${PATHNAME}${search}`);
const currentUrl = () => window.location.pathname + window.location.search;

let pushState: ReturnType<typeof spyOn<History, "pushState">>;
let replaceState: ReturnType<typeof spyOn<History, "replaceState">>;

beforeAll(() => jest.useFakeTimers());
afterAll(() => jest.useRealTimers());

beforeEach(() => {
  syncedSearch = "";
  router.push.mockClear();
  router.replace.mockClear();
  setOrigin();
  setLocation("");
  pushState = spyOn(window.history, "pushState");
  replaceState = spyOn(window.history, "replaceState");
});

afterEach(() => {
  cleanup();
  pushState.mockRestore();
  replaceState.mockRestore();
});

async function mount(search = "", options: Options = {}) {
  setLocation(search);
  replaceState.mockClear();
  const view = renderHook((props: Options) => useTableUrlState(props), {
    initialProps: options,
  });
  await act(async () => {});
  return view;
}

const advance = (ms: number) =>
  act(() => {
    jest.advanceTimersByTime(ms);
  });

describe("useTableUrlState adoption & serialisation", () => {
  it("adopts q, sort, cols, order, widths, group, and known/cf_ filters while dropping malformed entries", async () => {
    const { result } = await mount(
      "?q=demo%20mix&sort=title.desc,bpm.asc,key,.desc&cols=-isrc,title,&order=bpm,,title&w=title:240,bpm:80.4,key:wide,bare&group=status,,collection&status=2&explicit=true&cf_12=3..9&cf_x=1&colour=red&genre="
    );
    expect(result.current.state).toEqual({
      globalFilter: "demo mix",
      sorting: [
        { id: "title", desc: true },
        { id: "bpm", desc: false },
        { id: "key", desc: false },
      ],
      columnVisibility: { isrc: false, title: true },
      columnOrder: ["bpm", "title"],
      columnSizing: { title: 240, bpm: 80.4 },
      grouping: ["status", "collection"],
      columnFilters: { status: "2", explicit: "true", cf_12: "3..9" },
    });
    expect(result.current.viewParams()).toMatchObject({
      q: "demo mix",
      sort: "title.desc,bpm.asc,key.asc",
      status: "2",
      explicit: "true",
      cf_12: "3..9",
      group: "status,collection",
    });
  });

  it("writes and clears cf_ filters and round-trips explicit, cf_, and inDit through saved views", async () => {
    const { result } = await mount(
      "?explicit=false&cf_2=..5&inDit=false&page=3"
    );
    const saved = result.current.viewQuery();
    expect(saved).toBe("explicit=false&inDit=false&cf_2=..5");

    await act(async () => result.current.applyViewQuery(""));
    expect(result.current.state.columnFilters).toEqual({});
    await act(async () => result.current.applyViewQuery(saved));
    expect(result.current.state.columnFilters).toEqual({
      explicit: "false",
      inDit: "false",
      cf_2: "..5",
    });

    await act(async () => result.current.setColumnFilter("cf_2", null));
    advance(0);
    expect(currentUrl()).not.toContain("cf_2=");
  });

  it("supports updater functions and clears filters on null or empty string", async () => {
    const { result } = await mount("?sort=title.asc&status=2&daw=Ableton");
    act(() =>
      result.current.setSorting((prev: { id: string; desc: boolean }[]) => [
        ...prev,
        { id: "bpm", desc: true },
      ])
    );
    expect(result.current.state.sorting).toEqual([
      { id: "title", desc: false },
      { id: "bpm", desc: true },
    ]);

    act(() => result.current.setColumnFilter("status", null));
    act(() => result.current.setColumnFilter("daw", ""));
    expect(result.current.state.columnFilters).toEqual({});
  });
});

describe("useTableUrlState first run & emptyQuery", () => {
  it("leaves a canonical URL untouched and consumes the first run so the next change pushes", async () => {
    const { result } = await mount("?q=demo&sort=title.desc");
    advance(1000);
    expect(pushState).not.toHaveBeenCalled();
    expect(replaceState).not.toHaveBeenCalled();

    act(() => result.current.setSorting([{ id: "title", desc: false }]));
    advance(0);
    expect(pushState).toHaveBeenCalledTimes(1);
    expect(replaceState).not.toHaveBeenCalled();
  });

  it("canonicalises non-canonical URLs by replace keeping unrelated params, using router.replace in navigate mode", async () => {
    const local = await mount("?utm=1&page=abc&w=title:240.6");
    advance(0);
    expect(pushState).not.toHaveBeenCalled();
    expect(replaceState).toHaveBeenCalledTimes(1);
    expect(currentUrl()).toBe(`${PATHNAME}?utm=1&w=title%3A241`);
    local.unmount();

    await mount("?page=0", { navigate: true });
    advance(0);
    expect(router.replace).toHaveBeenCalledWith(PATHNAME, { scroll: false });
    expect(replaceState).not.toHaveBeenCalled();
  });

  it("applies emptyQuery via replace on bare mount without navigating, and pushes emptyQuery when emptying later", async () => {
    const bare = await mount("", { navigate: true, emptyQuery: "view=list" });
    advance(0);
    expect(replaceState).toHaveBeenCalledTimes(1);
    expect(currentUrl()).toBe(`${PATHNAME}?view=list`);
    expect(router.replace).not.toHaveBeenCalled();
    bare.unmount();

    const { result } = await mount("?q=demo", {
      navigate: true,
      emptyQuery: "view=list",
    });
    await act(async () => result.current.applyViewQuery(""));
    advance(0);
    expect(router.push).toHaveBeenCalledWith(`${PATHNAME}?view=list`, {
      scroll: false,
    });
  });
});

describe("useTableUrlState push vs debounced replace", () => {
  it("pushes immediately on structural changes and drillIntoGroup", async () => {
    const { result } = await mount("?group=status");
    act(() => result.current.drillIntoGroup("status", "3"));
    advance(0);
    expect(pushState).toHaveBeenCalledTimes(1);
    expect(currentUrl()).toBe(`${PATHNAME}?status=3`);

    act(() => result.current.setSorting([{ id: "title", desc: true }]));
    advance(0);
    expect(pushState).toHaveBeenCalledTimes(2);
    expect(currentUrl()).toBe(`${PATHNAME}?status=3&sort=title.desc`);

    act(() => result.current.setColumnVisibility({ isrc: false }));
    advance(0);
    expect(pushState).toHaveBeenCalledTimes(3);
    expect(currentUrl()).toBe(
      `${PATHNAME}?status=3&sort=title.desc&cols=-isrc`
    );
  });

  it("debounces search and column resize via replace and collapses bursts into one write", async () => {
    const { result } = await mount();
    act(() => result.current.setGlobalFilter("d"));
    advance(100);
    act(() => result.current.setGlobalFilter("dem"));
    advance(149);
    expect(currentUrl()).toBe(PATHNAME);
    advance(1);
    expect(replaceState).toHaveBeenCalledTimes(1);
    expect(pushState).not.toHaveBeenCalled();
    expect(currentUrl()).toBe(`${PATHNAME}?q=dem`);

    replaceState.mockClear();
    act(() => result.current.setColumnSizing({ title: 240.6, bpm: 80.2 }));
    advance(150);
    expect(replaceState).toHaveBeenCalledTimes(1);
    expect(currentUrl()).toBe(`${PATHNAME}?q=dem&w=title%3A241%2Cbpm%3A80`);
  });

  it("lets a push swallow a pending debounced search replace", async () => {
    const { result } = await mount();
    act(() => result.current.setGlobalFilter("demo"));
    advance(50);
    act(() => result.current.setSorting([{ id: "title", desc: false }]));
    advance(0);
    expect(replaceState).not.toHaveBeenCalled();
    expect(pushState).toHaveBeenCalledTimes(1);
    expect(currentUrl()).toBe(`${PATHNAME}?q=demo&sort=title.asc`);
    advance(1000);
    expect(pushState).toHaveBeenCalledTimes(1);
  });
});

describe("useTableUrlState navigate mode", () => {
  it("routes data-affecting changes through router.push and debounced search through router.replace", async () => {
    const { result } = await mount("", { navigate: true });

    act(() => result.current.setSorting([{ id: "title", desc: true }]));
    advance(0);
    expect(router.push).toHaveBeenCalledWith(`${PATHNAME}?sort=title.desc`, {
      scroll: false,
    });

    act(() => result.current.setColumnFilter("status", "2"));
    advance(0);
    expect(router.push).toHaveBeenCalledTimes(2);

    act(() => result.current.setGlobalFilter("demo"));
    advance(299);
    expect(router.replace).not.toHaveBeenCalled();
    advance(1);
    expect(router.replace).toHaveBeenCalledWith(
      `${PATHNAME}?q=demo&sort=title.desc&status=2`,
      { scroll: false }
    );
    expect(pushState).not.toHaveBeenCalled();
    expect(replaceState).not.toHaveBeenCalled();
  });

  it("writes layout-only changes (visibility, order, resize) via history, never triggering router navigation", async () => {
    const { result } = await mount("", { navigate: true });

    act(() => result.current.setColumnVisibility({ isrc: false }));
    advance(0);
    act(() => result.current.setColumnOrder(["bpm", "title"]));
    advance(0);
    act(() => result.current.setColumnSizing({ title: 200 }));
    advance(300);

    expect(pushState).toHaveBeenCalledTimes(2);
    expect(replaceState).toHaveBeenCalledTimes(1);
    expect(router.push).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
  });
});

describe("useTableUrlState popstate & saved view queries", () => {
  it("re-adopts popstate in both modes without pushing a history entry even for legacy page params or alternate param order", async () => {
    const local = await mount("?q=first");
    setLocation("?q=second&sort=bpm.desc");
    act(() => {
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(local.result.current.state.globalFilter).toBe("second");
    advance(1000);
    expect(pushState).not.toHaveBeenCalled();
    expect(replaceState).not.toHaveBeenCalled();

    setLocation("?page=3&sort=bpm.desc&q=third");
    act(() => {
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(local.result.current.state.globalFilter).toBe("third");
    expect(local.result.current.state.sorting).toEqual([
      { id: "bpm", desc: true },
    ]);
    advance(1000);
    expect(pushState).not.toHaveBeenCalled();
    expect(replaceState).not.toHaveBeenCalled();
    local.unmount();

    const nav = await mount("?q=first", { navigate: true });
    setLocation("?page=2&sort=title.asc&q=second");
    act(() => {
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(nav.result.current.state.globalFilter).toBe("second");
    expect(nav.result.current.state.sorting).toEqual([
      { id: "title", desc: false },
    ]);
    advance(1000);
    expect(router.push).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
    expect(pushState).not.toHaveBeenCalled();
    expect(replaceState).not.toHaveBeenCalled();
  });

  it("replaces the entire view on applyViewQuery, preserving unrelated params and round-tripping viewQuery", async () => {
    const { result } = await mount(
      "?keep=1&page=4&group=status&w=title:200&order=bpm,title&cols=-isrc&status=2&sort=title.desc&q=demo&utm=1"
    );
    const saved = result.current.viewQuery();
    expect(saved).toBe(
      "q=demo&sort=title.desc&cols=-isrc&order=bpm%2Ctitle&w=title%3A200&group=status&status=2"
    );

    act(() => result.current.applyViewQuery("sort=bpm.desc"));
    advance(0);
    expect(pushState).toHaveBeenCalledTimes(1);
    expect(currentUrl()).toBe(`${PATHNAME}?keep=1&sort=bpm.desc&utm=1`);

    act(() => result.current.applyViewQuery(saved));
    expect(result.current.viewQuery()).toBe(saved);
  });

  it("routes applyViewQuery through router.push in navigate mode", async () => {
    const { result } = await mount("?q=demo&page=2", { navigate: true });
    act(() => result.current.applyViewQuery("status=3"));
    advance(0);
    expect(router.push).toHaveBeenCalledWith(`${PATHNAME}?status=3`, {
      scroll: false,
    });
  });

  it("syncs Next.js useSearchParams on shallow table writes by omitting __NA/_N", async () => {
    pushState.mockRestore();
    replaceState.mockRestore();

    const tree = ["root", { children: [] }];
    nativeReplaceState(
      { __NA: true, __PRIVATE_NEXTJS_INTERNALS_TREE: tree },
      "",
      PATHNAME
    );

    const passedData: unknown[] = [];
    const origPush = window.history.pushState.bind(window.history);
    const origReplace = window.history.replaceState.bind(window.history);

    const wrapNext = (fn: typeof origPush): typeof window.history.pushState => {
      return function nextPatched(
        data: unknown,
        unused: string,
        url?: string | URL | null
      ) {
        passedData.push(data);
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
          syncedSearch = parsed.search.replace(/^\?/, "");
        }
        return fn(merged, unused, url);
      };
    };

    window.history.pushState = wrapNext(origPush);
    window.history.replaceState = wrapNext(origReplace);

    try {
      const { result } = renderHook(() =>
        useTableUrlState({ navigate: true, emptyQuery: "view=list" })
      );
      await act(async () => {});
      // Mount canonicalisation (shallow replace)
      advance(0);
      expect(useSearchParamsMock().toString()).toBe("view=list");

      // Layout-only visibility change (shallow push)
      act(() => result.current.setColumnVisibility({ isrc: false }));
      advance(0);
      expect(useSearchParamsMock().get("cols")).toBe("-isrc");

      // Layout-only column resize (shallow debounced replace)
      act(() => result.current.setColumnSizing({ title: 220 }));
      advance(300);
      expect(useSearchParamsMock().get("w")).toBe("title:220");

      // None of the shallow history calls passed Next's private keys.
      for (const data of passedData) {
        const record =
          data && typeof data === "object"
            ? (data as Record<string, unknown>)
            : null;
        expect(record?.__NA).toBeUndefined();
        expect(record?._N).toBeUndefined();
      }
      expect((window.history.state as Record<string, unknown>).__NA).toBe(true);
    } finally {
      window.history.pushState = origPush;
      window.history.replaceState = origReplace;
      pushState = spyOn(window.history, "pushState");
      replaceState = spyOn(window.history, "replaceState");
    }
  });

  it("re-adopts URL params on external searchParams changes and popstate in server-owned navigate mode", async () => {
    syncedSearch = "q=first&status=1";
    const view = await mount("?q=first&status=1", { navigate: true });
    expect(view.result.current.state.globalFilter).toBe("first");
    expect(view.result.current.state.columnFilters).toEqual({ status: "1" });

    // External router.push updates useSearchParams().
    syncedSearch = "q=second&status=2&sort=title.desc";
    setLocation("?q=second&status=2&sort=title.desc");
    view.rerender({ navigate: true });
    await act(async () => {});

    expect(view.result.current.state.globalFilter).toBe("second");
    expect(view.result.current.state.columnFilters).toEqual({ status: "2" });
    expect(view.result.current.state.sorting).toEqual([
      { id: "title", desc: true },
    ]);
    expect(router.push).not.toHaveBeenCalled();

    // Browser Back/Forward dispatches popstate.
    syncedSearch = "q=first&status=1";
    setLocation("?q=first&status=1");
    act(() => {
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(view.result.current.state.globalFilter).toBe("first");
    expect(view.result.current.state.columnFilters).toEqual({ status: "1" });
    expect(view.result.current.state.sorting).toEqual([]);
  });
});
