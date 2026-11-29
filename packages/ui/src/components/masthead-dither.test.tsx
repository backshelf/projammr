import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";

import { MastheadDither } from "./masthead-dither";

describe("MastheadDither", () => {
  afterEach(() => {
    cleanup();
    document.documentElement.removeAttribute("data-dither");
  });

  it("renders a hidden decorative canvas by default", () => {
    const { container } = render(<MastheadDither imageUrl={null} />);
    const canvas = container.querySelector("canvas");
    expect(canvas).not.toBeNull();
    expect(canvas?.getAttribute("aria-hidden")).toBe("true");
    expect(canvas?.getAttribute("data-slot")).toBe("masthead-dither");
  });

  it("unmounts completely when data-dither is off", () => {
    document.documentElement.setAttribute("data-dither", "off");
    const { container } = render(<MastheadDither imageUrl={null} />);
    expect(container.querySelector("canvas")).toBeNull();
  });

  it("fills the full viewport when fullBleed is enabled", () => {
    const { container } = render(<MastheadDither imageUrl={null} fullBleed />);
    const canvas = container.querySelector("canvas");
    expect(canvas?.className).toContain("inset-0");
    expect(canvas?.className).toContain("h-full");
    expect(canvas?.hasAttribute("data-full-bleed")).toBe(true);
  });
});
