import { describe, expect, it } from "bun:test";
import {
  changeBarFractions,
  changeHotspots,
  formatAlignmentBadge,
} from "./change-strip";

describe("change-strip", () => {
  it("averages change values, suppresses sub-threshold noise below 0.15, and handles empty input", () => {
    expect(changeBarFractions([0, 1], 2)).toEqual([0, 1]);
    expect(changeBarFractions([0.05, 0.14, 0.15, 0.6], 4)).toEqual([
      0, 0, 0.15, 0.6,
    ]);
    expect(changeBarFractions([], 2)).toEqual([]);
  });

  it("extracts up to 3 top hotspot stretches ordered chronologically", () => {
    const change = [
      0, 0.4, 0.5, 0, 0, 0, 0.2, 0, 0, 0, 0.8, 0.9, 0.7, 0, 0, 0.6, 0.6,
    ];
    const spots = changeHotspots(change, 3);
    expect(spots.map((s) => [s.startMs, s.endMs])).toEqual([
      [1000, 3000],
      [10_000, 13_000],
      [15_000, 17_000],
    ]);
  });

  it("formats alignment offsets and returns null when unaligned", () => {
    expect(formatAlignmentBadge(false, 1200)).toBeNull();
    expect(formatAlignmentBadge(true, 0)).toBe("aligned");
    expect(formatAlignmentBadge(true, 1200)).toBe("aligned +1.2s");
    expect(formatAlignmentBadge(true, -500)).toBe("aligned −0.5s");
  });
});
