import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, spyOn } from "bun:test";
import { stubGlobal, unstubAllGlobals } from "@workspace/test/globals";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  MOBILE_BREAKPOINT,
  MOBILE_QUERY,
  useIsMobile,
  ViewportProvider,
} from "./use-mobile";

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
  it("asks the same query as the phone variant, whose complement is md", () => {
    const css = readFileSync(
      join(import.meta.dir, "../styles/foundation.css"),
      "utf8"
    );
    expect(css).toContain(`@custom-variant phone (@media ${MOBILE_QUERY});`);
    expect(css).toContain(`@custom-variant md (@media not (${MOBILE_QUERY}));`);
  });

  it("counts a touchscreen on its side as a phone while it is short", () => {
    expect(MOBILE_QUERY).toContain(
      "(orientation: landscape) and (height < 31.25rem)"
    );
    stubGlobal("innerWidth", 844);
    stubGlobal("matchMedia", (query: string) => ({
      matches: query === MOBILE_QUERY,
      media: query,
      addEventListener() {},
      removeEventListener() {},
    }));
    expect(renderHook(() => useIsMobile()).result.current).toBe(true);
  });

  it("subscribes to the phone query and matches fractional viewport widths consistently with CSS", () => {
    const queries: string[] = [];
    stubGlobal("innerWidth", MOBILE_BREAKPOINT);
    stubGlobal("matchMedia", (query: string) => {
      queries.push(query);
      return {
        matches: query === MOBILE_QUERY,
        media: query,
        addEventListener() {},
        removeEventListener() {},
      };
    });

    const { result } = renderHook(() => useIsMobile());
    expect(queries).toContain(MOBILE_QUERY);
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
