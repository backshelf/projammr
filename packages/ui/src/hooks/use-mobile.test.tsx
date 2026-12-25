import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, spyOn } from "bun:test";
import { stubGlobal, unstubAllGlobals } from "@workspace/test/globals";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { MOBILE_BREAKPOINT, useIsMobile, ViewportProvider } from "./use-mobile";

afterEach(() => {
  cleanup();
  unstubAllGlobals();
});

function Probe() {
  const isMobile = useIsMobile();
  return (
    <span data-mobile={String(isMobile)}>
      {isMobile ? "mobile" : "desktop"}
    </span>
  );
}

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

  it("uses ViewportProvider initialTier during SSR and defaults to desktop without a provider", () => {
    expect(renderToString(<Probe />)).toContain("desktop");
    expect(
      renderToString(
        <ViewportProvider initialTier="mobile">
          <Probe />
        </ViewportProvider>
      )
    ).toContain("mobile");
    expect(
      renderToString(
        <ViewportProvider initialTier="desktop">
          <Probe />
        </ViewportProvider>
      )
    ).toContain("desktop");
  });

  it("hydrates without mismatch warnings when the server hint disagrees with live matchMedia and reconciles after commit", async () => {
    const consoleError = spyOn(console, "error").mockImplementation(() => {});
    let matches = false;
    const listeners = new Set<() => void>();

    stubGlobal("innerWidth", 1024);
    stubGlobal("matchMedia", () => ({
      get matches() {
        return matches;
      },
      addEventListener: (_event: string, fn: () => void) => listeners.add(fn),
      removeEventListener: (_event: string, fn: () => void) =>
        listeners.delete(fn),
    }));

    const element = (
      <ViewportProvider initialTier="mobile">
        <Probe />
      </ViewportProvider>
    );
    const html = renderToString(element);
    expect(html).toContain("mobile");

    const container = document.createElement("div");
    container.innerHTML = html;
    document.body.appendChild(container);

    let root: ReturnType<typeof hydrateRoot> | null = null;
    try {
      await act(async () => {
        root = hydrateRoot(container, element);
      });

      // Live viewport (1024px) wins after hydration commit without mismatch errors.
      expect(container.textContent).toBe("desktop");
      expect(consoleError).not.toHaveBeenCalled();

      // Subsequent media query change updates live.
      await act(async () => {
        matches = true;
        stubGlobal("innerWidth", 390);
        for (const fn of listeners) fn();
      });
      expect(container.textContent).toBe("mobile");
    } finally {
      await act(async () => {
        root?.unmount();
      });
      container.remove();
      consoleError.mockRestore();
    }
  });
});
