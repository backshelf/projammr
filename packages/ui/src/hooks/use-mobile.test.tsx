import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";
import { stubGlobal, unstubAllGlobals } from "@workspace/test/globals";
import { MOBILE_BREAKPOINT, useIsMobile } from "./use-mobile";

afterEach(() => {
  cleanup();
  unstubAllGlobals();
});

describe("useIsMobile", () => {
  it("subscribes to (width < 768px) and matches fractional viewport widths consistently with CSS", () => {
    const queries: string[] = [];
    stubGlobal("innerWidth", MOBILE_BREAKPOINT);
    stubGlobal("matchMedia", (query: string) => {
      queries.push(query);
      return {
        matches: query === `(width < ${MOBILE_BREAKPOINT}px)`,
        media: query,
        addEventListener() {},
        removeEventListener() {},
      };
    });

    const { result } = renderHook(() => useIsMobile());
    expect(queries).toContain(`(width < ${MOBILE_BREAKPOINT}px)`);
    expect(result.current).toBe(true);
  });
});
