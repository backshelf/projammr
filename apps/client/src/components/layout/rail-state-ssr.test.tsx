import { ArtProvider } from "@/components/art/ArtProvider";
import { EntityPageSkeleton } from "@/components/layout/EntityPageSkeleton";
import { RailStateProvider } from "@/components/layout/RailStateProvider";
import RightSideBlur from "@/components/layout/RightSideBlur";
import {
  RAIL_COOKIE,
  readRailCookieFromDocument,
} from "@/components/layout/rail-cookie";
import { resetRailState } from "@/components/layout/rail-state";
import { CANVAS } from "@/components/layout/shell";
import { Masthead } from "@/components/masthead/Masthead";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { stubGlobal, unstubAllGlobals } from "@workspace/test/globals";
import { MotionProvider } from "@workspace/ui/components/motion-provider";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";

type HappyWindow = { happyDOM: { setURL(url: string): void } };
const happyDOM = (window as unknown as HappyWindow).happyDOM;
const START_URL = window.location.href;

function clearRailCookie() {
  document.cookie = `${RAIL_COOKIE}=; path=/; max-age=0; samesite=lax`;
}

function EntityShell({ initialCollapsed }: { initialCollapsed: boolean }) {
  return (
    <MotionProvider>
      <RailStateProvider initialCollapsed={initialCollapsed}>
        <ArtProvider artwork={null}>
          <Masthead
            title="Demo Track"
            hasRail
            collapsedStatus={<span data-testid="collapsed-chip">In mix</span>}
          />
          <RightSideBlur>
            <div>Rail details</div>
          </RightSideBlur>
        </ArtProvider>
      </RailStateProvider>
    </MotionProvider>
  );
}

describe("rail-state SSR and hydration", () => {
  beforeEach(() => {
    happyDOM.setURL("http://localhost/");
    stubGlobal("matchMedia", () => ({
      matches: false,
      addEventListener() {},
      removeEventListener() {},
    }));
    window.localStorage.clear();
    clearRailCookie();
    resetRailState();
  });

  afterEach(() => {
    cleanup();
    unstubAllGlobals();
    window.localStorage.clear();
    clearRailCookie();
    resetRailState();
    happyDOM.setURL(START_URL);
  });

  it("renders collapsed SSR markup across ArtProvider, RightSideBlur, and Masthead when rail_collapsed=1", () => {
    const html = renderToString(<EntityShell initialCollapsed={true} />);

    expect(html).toContain('data-rail-collapsed="true"');
    expect(html).toContain('aria-label="Open details rail"');
    expect(html).toContain('data-testid="collapsed-chip"');
    expect(html).toContain('data-collapsed="true"');
    expect(html).toContain('aria-hidden="true"');
  });

  it("renders expanded SSR markup when rail_collapsed is not set", () => {
    const html = renderToString(<EntityShell initialCollapsed={false} />);

    expect(html).not.toContain('data-rail-collapsed="true"');
    expect(html).not.toContain('aria-label="Open details rail"');
    expect(html).not.toContain('data-testid="collapsed-chip"');
    expect(html).not.toContain('data-collapsed="true"');
  });

  it("hydrates collapsed SSR markup with zero React hydration errors", async () => {
    document.cookie = `${RAIL_COOKIE}=1; path=/; samesite=lax`;
    resetRailState();

    const ssrHtml = renderToString(<EntityShell initialCollapsed={true} />);
    const container = document.createElement("div");
    container.innerHTML = ssrHtml;
    document.body.appendChild(container);

    const recoverableErrors: unknown[] = [];
    const originalConsoleError = console.error;
    const consoleErrors: unknown[][] = [];
    console.error = (...args: unknown[]) => {
      consoleErrors.push(args);
    };

    let root: ReturnType<typeof hydrateRoot> | null = null;
    try {
      await act(async () => {
        root = hydrateRoot(container, <EntityShell initialCollapsed={true} />, {
          onRecoverableError(error) {
            recoverableErrors.push(error);
          },
        });
      });

      expect(recoverableErrors).toHaveLength(0);
      expect(consoleErrors).toHaveLength(0);

      const arrival = container.querySelector('[data-rail-collapsed="true"]');
      expect(arrival).not.toBeNull();
      const aside = container.querySelector("#rightside");
      expect(aside?.getAttribute("data-collapsed")).toBe("true");
      expect(aside?.getAttribute("aria-hidden")).toBe("true");
      expect(
        container.querySelector('[aria-label="Open details rail"]')
      ).not.toBeNull();
    } finally {
      await act(async () => {
        root?.unmount();
      });
      console.error = originalConsoleError;
      container.remove();
    }
  });

  it("migrates a legacy localStorage preference into the cookie when no cookie exists yet", () => {
    window.localStorage.setItem("projammr.rail.collapsed", "1");
    clearRailCookie();
    resetRailState();

    const { container } = render(<EntityShell initialCollapsed={false} />);

    expect(readRailCookieFromDocument(document.cookie)).toBe(true);
    expect(
      container.querySelector('[data-rail-collapsed="true"]')
    ).not.toBeNull();
    expect(
      screen.getByRole("button", { name: "Open details rail" })
    ).toBeTruthy();
  });

  it("synchronizes cross-tab rail toggles via window storage events", () => {
    const { container } = render(<EntityShell initialCollapsed={false} />);
    expect(container.querySelector('[data-rail-collapsed="true"]')).toBeNull();

    act(() => {
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: "projammr.rail.collapsed",
          newValue: "1",
        })
      );
    });

    expect(
      container.querySelector('[data-rail-collapsed="true"]')
    ).not.toBeNull();
    expect(readRailCookieFromDocument(document.cookie)).toBe(true);

    act(() => {
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: "projammr.rail.collapsed",
          newValue: "0",
        })
      );
    });

    expect(container.querySelector('[data-rail-collapsed="true"]')).toBeNull();
    expect(readRailCookieFromDocument(document.cookie)).toBe(false);
  });

  it("updates cookie and DOM when toggling the rail from the Masthead reopen button", () => {
    document.cookie = `${RAIL_COOKIE}=1; path=/; samesite=lax`;
    resetRailState();

    const { container } = render(<EntityShell initialCollapsed={true} />);
    const reopen = screen.getByRole("button", { name: "Open details rail" });
    fireEvent.click(reopen);

    expect(container.querySelector('[data-rail-collapsed="true"]')).toBeNull();
    expect(readRailCookieFromDocument(document.cookie)).toBe(false);
    expect(window.localStorage.getItem("projammr.rail.collapsed")).toBe("0");
  });

  it("snaps CANVAS grid-template-columns and suspends backdrop blur on Rail until transition settles", () => {
    expect(CANVAS).not.toContain("motion-move");
    expect(CANVAS).not.toContain("duration-(--dur-settle)");
    expect(CANVAS).toContain(
      "data-[rail-collapsed=true]:grid-cols-[minmax(0,1fr)_0px]"
    );
    expect(CANVAS).toContain("stack:grid-cols-[minmax(0,1fr)]");

    document.cookie = `${RAIL_COOKIE}=1; path=/; samesite=lax`;
    resetRailState();

    const { container } = render(<EntityShell initialCollapsed={true} />);
    const rail = container.querySelector("#rightside .rail") as HTMLElement;
    expect(rail).not.toBeNull();

    // Settled initial render keeps glass blur and no transitioning flag.
    expect(rail.hasAttribute("data-transitioning")).toBe(false);
    expect(rail.className).toContain("backdrop-blur-[20px]");
    expect(rail.className).toContain("backdrop-saturate-[1.2]");
    expect(rail.className).toContain("bg-glass");

    // Toggling the rail swaps to an opaque surface while sliding on the compositor.
    fireEvent.click(screen.getByRole("button", { name: "Open details rail" }));
    expect(rail.getAttribute("data-transitioning")).toBe("true");
    expect(rail.className).not.toContain("backdrop-blur-[20px]");
    expect(rail.className).not.toContain("backdrop-saturate-[1.2]");
    expect(rail.className).toContain("bg-paper");
    expect(rail.className).toContain("backdrop-filter-none");
    expect(rail.className).toContain("translate-x-0");
    expect(rail.className).toContain("motion-move");

    // Restores glass blur once the compositor transition settles.
    const transitionEnd = new Event("transitionend", { bubbles: true });
    Object.defineProperty(transitionEnd, "propertyName", {
      value: "translate",
    });
    fireEvent(rail, transitionEnd);
    expect(rail.hasAttribute("data-transitioning")).toBe(false);
    expect(rail.className).toContain("backdrop-blur-[20px]");
    expect(rail.className).toContain("backdrop-saturate-[1.2]");
    expect(rail.className).toContain("bg-glass");
  });

  it("renders EntityPageSkeleton collapsed on SSR and hydrates with zero React hydration errors", async () => {
    document.cookie = `${RAIL_COOKIE}=1; path=/; samesite=lax`;
    resetRailState();

    const tree = (
      <RailStateProvider initialCollapsed={true}>
        <EntityPageSkeleton label="Loading project" showCover />
      </RailStateProvider>
    );

    const ssrHtml = renderToString(tree);
    expect(ssrHtml).toContain('data-rail-collapsed="true"');
    expect(ssrHtml).toContain('data-collapsed="true"');
    expect(ssrHtml).toContain("hidden stack:block");

    const container = document.createElement("div");
    container.innerHTML = ssrHtml;
    document.body.appendChild(container);

    const recoverableErrors: unknown[] = [];
    const originalConsoleError = console.error;
    const consoleErrors: unknown[][] = [];
    console.error = (...args: unknown[]) => {
      consoleErrors.push(args);
    };

    let root: ReturnType<typeof hydrateRoot> | null = null;
    try {
      await act(async () => {
        root = hydrateRoot(container, tree, {
          onRecoverableError(error) {
            recoverableErrors.push(error);
          },
        });
      });

      expect(recoverableErrors).toHaveLength(0);
      expect(consoleErrors).toHaveLength(0);

      const canvas = container.querySelector('[aria-label="Loading project"]');
      expect(canvas?.getAttribute("data-rail-collapsed")).toBe("true");
      const aside = container.querySelector("aside");
      expect(aside?.getAttribute("data-collapsed")).toBe("true");
      expect(aside?.className).toContain("hidden");
      expect(aside?.className).toContain("stack:block");
    } finally {
      await act(async () => {
        root?.unmount();
      });
      console.error = originalConsoleError;
      container.remove();
    }
  });

  it("renders EntityPageSkeleton expanded on SSR when rail_collapsed is false", () => {
    const html = renderToString(
      <RailStateProvider initialCollapsed={false}>
        <EntityPageSkeleton label="Loading page" />
      </RailStateProvider>
    );

    expect(html).not.toContain('data-rail-collapsed="true"');
    expect(html).not.toContain('data-collapsed="true"');
    expect(html).not.toContain("hidden stack:block");
  });
});
