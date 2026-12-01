import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

const replace = mock(() => {});
mock.module("next/navigation", () => ({
  useRouter: () => ({ replace }),
  usePathname: () => "/project/7/track/all",
  useSearchParams: () => new URLSearchParams("sort=title"),
}));

const { useParamWriter } = await import("./use-param-writer");

afterEach(() => {
  cleanup();
  replace.mockClear();
  window.history.replaceState({}, "", "/");
});

describe("useParamWriter", () => {
  it("preserves existing window.history.state during shallow replaceState updates", () => {
    window.location.href =
      "https://projammr.test/project/7/track/all?sort=title";
    const initialState = { __NA: true, __pjEntry: "entry-42" };
    window.history.replaceState(
      initialState,
      "",
      "/project/7/track/all?sort=title"
    );

    const { result } = renderHook(() => useParamWriter({ shallow: true }));
    result.current.write({ peek: "12" });

    expect(window.location.pathname + window.location.search).toBe(
      "/project/7/track/all?sort=title&peek=12"
    );
    expect(window.history.state).toEqual(initialState);
    expect(replace).not.toHaveBeenCalled();
  });
});
