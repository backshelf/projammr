import { describe, expect, it } from "bun:test";
import { DEFAULT_VISUALS } from "@/lib/policies/visuals";
import {
  loudnessStripFractions,
  loudnessStripReference,
} from "./loudness-strip";

describe("loudness-strip", () => {
  it("maps floor/midpoint/ceiling to 0..1 and preserves null buckets", () => {
    expect(loudnessStripFractions([-28, -14, 0], 3)).toEqual([0, 0.5, 1]);
    expect(loudnessStripFractions([null, null], 2)).toEqual([null, null]);
  });

  it("positions the reference line from the visuals policy target", () => {
    expect(loudnessStripReference(DEFAULT_VISUALS.loudnessReferenceLufs)).toBe(
      0.5
    );
    expect(loudnessStripReference(-7)).toBe(0.75);
  });
});
