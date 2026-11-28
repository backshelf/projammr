import { describe, expect, it } from "bun:test";

import { bindsScroll, scrolled } from "./masthead-scroll";

describe("masthead-scroll", () => {
  it("clamps scroll interpolation at resting and receded bounds and interpolates linearly between", () => {
    expect(scrolled(0, 560, [1, 0.35])).toBe(1);
    expect(scrolled(-200, 560, [1, 0.35])).toBe(1);
    expect(scrolled(5000, 560, [1, 0.35])).toBe(0.35);
    expect(scrolled(280, 560, [1, 0.35])).toBeCloseTo(0.675, 10);
    expect(scrolled(140, 560, [0, -48])).toBeCloseTo(-12, 10);
  });

  it("defers scroll binding during an arriving entrance at top, but binds immediately on restored scroll or once settled", () => {
    expect(bindsScroll(false, 0)).toBe(false);
    expect(bindsScroll(false, 480)).toBe(true);
    expect(bindsScroll(true, 0)).toBe(true);
  });
});
