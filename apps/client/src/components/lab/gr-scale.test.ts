import { describe, expect, it } from "bun:test";

import { GR_RULER, grFraction } from "@/components/lab/gr-scale";
import { positionOf } from "@workspace/ui/lib/ruler-scale";

describe("grFraction", () => {
  it("scales positive dB reduction across 0..1, clamping past the floor and handling NaN", () => {
    expect(grFraction(0)).toBe(0);
    expect(grFraction(6)).toBeCloseTo(0.25);
    expect(grFraction(12)).toBeCloseTo(0.5);
    expect(grFraction(40)).toBe(1);
    expect(grFraction(Number.NaN)).toBe(0);
  });

  it("aligns its travel from the 0 dB end with the ruler scale", () => {
    const cut = 6;
    const fromRight = 100 - positionOf(-cut, GR_RULER.min, GR_RULER.max);
    expect(grFraction(cut) * 100).toBeCloseTo(fromRight);
  });
});
