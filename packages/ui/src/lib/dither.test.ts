import { describe, expect, it } from "bun:test";

import {
  DITHER_GLYPHS,
  evaluateDitherCell,
  glyphTierFor,
  proceduralField,
  sampleLuminanceGrid,
} from "./dither";

describe("glyph-dither engine", () => {
  it("maps intensity bands monotonically onto the 6 Marathon glyph tiers", () => {
    expect(DITHER_GLYPHS).toEqual(["·", "/", "×", "◎", "□", "■"]);
    expect(glyphTierFor(0.05)).toBe(-1);
    expect(glyphTierFor(0.18)).toBe(0);
    expect(glyphTierFor(0.3)).toBe(1);
    expect(glyphTierFor(0.45)).toBe(2);
    expect(glyphTierFor(0.6)).toBe(3);
    expect(glyphTierFor(0.75)).toBe(4);
    expect(glyphTierFor(0.95)).toBe(5);
  });

  it("normalizes RGBA pixel luminance cleanly into [0, 1]", () => {
    // 2x1: black pixel + white pixel
    const rgba = new Uint8ClampedArray([0, 0, 0, 255, 255, 255, 255, 255]);
    const grid = sampleLuminanceGrid(rgba, 2, 1);
    expect(grid.length).toBe(2);
    expect(grid[0]).toBe(0);
    expect(grid[1]).toBe(1);
  });

  it("calms the bottom-left title zone and dissolves to zero at the bottom seam", () => {
    const grid = new Float32Array([1, 1, 1, 1]);
    const upperRight = evaluateDitherCell({
      nx: 0.8,
      ny: 0.2,
      col: 10,
      row: 2,
      phase: 0,
      subtle: false,
      grid,
      gridWidth: 2,
      gridHeight: 2,
    });
    const titleZone = evaluateDitherCell({
      nx: 0.2,
      ny: 0.55,
      col: 2,
      row: 6,
      phase: 0,
      subtle: false,
      grid,
      gridWidth: 2,
      gridHeight: 2,
    });
    const bottomSeam = evaluateDitherCell({
      nx: 0.8,
      ny: 1.0,
      col: 10,
      row: 12,
      phase: 0,
      subtle: false,
      grid,
      gridWidth: 2,
      gridHeight: 2,
    });

    expect(upperRight).toBeGreaterThan(titleZone);
    expect(bottomSeam).toBe(0);
  });

  it("falls back deterministically to procedural lobes when grid is null and attenuates in subtle mode", () => {
    const full = evaluateDitherCell({
      nx: 0.74,
      ny: 0.24,
      col: 12,
      row: 4,
      phase: 0,
      subtle: false,
      grid: null,
      gridWidth: 0,
      gridHeight: 0,
    });
    const subtle = evaluateDitherCell({
      nx: 0.74,
      ny: 0.24,
      col: 12,
      row: 4,
      phase: 0,
      subtle: true,
      grid: null,
      gridWidth: 0,
      gridHeight: 0,
    });

    expect(proceduralField(0.74, 0.24, 12, 4, 0)).toBeGreaterThan(0.5);
    expect(full).toBeGreaterThan(subtle);
    expect(subtle).toBeCloseTo(full * 0.62, 5);
  });
});
