import {
  APPEARANCE,
  readAppearance,
  useAppearance,
  useDensity,
} from "@workspace/ui/lib/appearance";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";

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
});
