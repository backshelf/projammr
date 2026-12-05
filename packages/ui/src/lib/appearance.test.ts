import { MastheadDither } from "@workspace/ui/components/masthead-dither";
import { ArrivalRoot } from "@workspace/ui/components/motion/arrival";
import { MotionProvider } from "@workspace/ui/components/motion-provider";
import {
  APPEARANCE,
  readAppearance,
  useAppearance,
  useDensity,
} from "@workspace/ui/lib/appearance";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";
import { createElement, type ComponentProps } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";

const root = document.documentElement;

afterEach(() => {
  cleanup();
  for (const { attribute } of Object.values(APPEARANCE))
    root.removeAttribute(attribute);
  document.head.querySelector("style[data-test-density]")?.remove();
});

describe("appearance hooks", () => {
  it("readAppearance reads valid attributes and falls back to defaults for missing or invalid values", () => {
    root.setAttribute("data-density", "compact");
    root.setAttribute("data-grain", "loud");
    expect(readAppearance("density")).toBe("compact");
    expect(readAppearance("text")).toBe("md");
    expect(readAppearance("grain")).toBe("full");
  });

  it("useAppearance reacts to <html> attribute mutations and removal", async () => {
    const { result } = renderHook(() => useAppearance("width"));
    expect(result.current).toBe("narrow");

    act(() => root.setAttribute("data-width", "wide"));
    await waitFor(() => expect(result.current).toBe("wide"));

    act(() => root.removeAttribute("data-width"));
    await waitFor(() => expect(result.current).toBe("narrow"));
  });

  it("useDensity defaults to 1 and reads the stylesheet --density factor", async () => {
    const style = document.createElement("style");
    style.dataset.testDensity = "";
    style.textContent = ':root[data-density="compact"] { --density: 0.5; }';
    document.head.append(style);

    const { result } = renderHook(() => useDensity());
    expect(result.current).toBe(1);

    act(() => root.setAttribute("data-density", "compact"));
    await waitFor(() => expect(result.current).toBe(0.5));
  });

  it("hydrates without mismatch when data-dither='off' and data-motion='reduce' are set pre-hydration", () => {
    const tree = createElement(
      MotionProvider,
      null as unknown as ComponentProps<typeof MotionProvider>,
      createElement(
        ArrivalRoot,
        { kind: "load" } as ComponentProps<typeof ArrivalRoot>,
        createElement(MastheadDither, { imageUrl: null })
      )
    );

    // Server render sees default appearance (no document attributes).
    const html = renderToString(tree);
    expect(html).toContain('data-slot="masthead-dither"');
    expect(html).toContain('data-arrival="load"');

    // Inline pre-hydration script applies user preferences to <html>.
    root.setAttribute("data-dither", "off");
    root.setAttribute("data-motion", "reduce");

    const container = document.createElement("div");
    container.innerHTML = html;
    document.body.append(container);

    const recoverableErrors: unknown[] = [];
    let hydrationRoot: ReturnType<typeof hydrateRoot> | undefined;
    try {
      act(() => {
        hydrationRoot = hydrateRoot(container, tree, {
          onRecoverableError(error) {
            recoverableErrors.push(error);
          },
        });
      });

      expect(recoverableErrors).toEqual([]);
      // Post-hydration, live DOM preferences take effect.
      expect(
        container.querySelector('[data-slot="masthead-dither"]')
      ).toBeNull();
      expect(container.firstElementChild?.hasAttribute("data-arrival")).toBe(
        false
      );
    } finally {
      act(() => {
        hydrationRoot?.unmount();
      });
      container.remove();
    }
  });
});
