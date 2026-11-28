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
const router = {
  push: mock(),
  replace: mock(),
  refresh: mock(),
  prefetch: mock(),
};

mock.module("next/navigation", () => ({
  useRouter: mock(() => router),
  usePathname: mock(() => PATHNAME),
  useSearchParams: mock(() => new URLSearchParams()),
}));

const { useTableLocalState } = await import("./use-table-local-state");
const { SEARCH_DEBOUNCE_MS } = await import("./use-table-url-state");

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

async function mount(search = "") {
  setLocation(search);
  const view = renderHook(() => useTableLocalState());
  await act(async () => {});
  return view;
}

const advance = (ms: number) =>
  act(() => {
    jest.advanceTimersByTime(ms);
  });

describe("useTableLocalState", () => {
  it("stays isolated from URL adoption, history/router writes, and popstate", async () => {
    const { result } = await mount("?keep=1&q=demo&sort=title.desc");
    expect(result.current.state.globalFilter).toBe("");
    expect(result.current.state.sorting).toEqual([]);

    act(() => {
      result.current.setGlobalFilter("demo");
      result.current.setSorting([{ id: "title", desc: true }]);
      result.current.setColumnFilter("status", "2");
    });
    advance(1000);
    expect(pushState).not.toHaveBeenCalled();
    expect(replaceState).not.toHaveBeenCalled();
    expect(router.push).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
    expect(currentUrl()).toBe(`${PATHNAME}?keep=1&q=demo&sort=title.desc`);

    setLocation("?q=back");
    act(() => {
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(result.current.state.globalFilter).toBe("demo");
  });

  it("applies and serialises saved view queries locally without touching the URL", async () => {
    const { result } = await mount();
    act(() => result.current.applyViewQuery("sort=title.desc&status=2"));
    expect(result.current.state.sorting).toEqual([{ id: "title", desc: true }]);
    expect(result.current.state.columnFilters).toEqual({ status: "2" });
    expect(result.current.viewQuery()).toBe("sort=title.desc&status=2");
    advance(1000);
    expect(pushState).not.toHaveBeenCalled();
    expect(replaceState).not.toHaveBeenCalled();
  });

  it("debounces search in viewParams while keeping input state immediate, and clears when emptied", async () => {
    const { result } = await mount();
    act(() => result.current.setGlobalFilter("demo"));
    expect(result.current.state.globalFilter).toBe("demo");
    expect(result.current.viewParams().q).toBeUndefined();

    advance(SEARCH_DEBOUNCE_MS);
    expect(result.current.viewParams().q).toBe("demo");

    act(() => result.current.setGlobalFilter(""));
    advance(SEARCH_DEBOUNCE_MS);
    expect(result.current.viewParams().q).toBeUndefined();
  });
});
