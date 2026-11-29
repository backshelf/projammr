import { describe, expect, it } from "bun:test";

import {
  createDitherEnvelope,
  DITHER_GLYPHS,
  evaluateDitherCell,
  fadeDitherEnvelope,
  glyphTierFor,
  proceduralField,
  readAnalyserBands,
  sampleLuminanceGrid,
  stepDitherEnvelope,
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

  it("calms the top breadcrumb strip, bottom-left title zone, and dissolves to zero at the bottom seam", () => {
    const grid = new Float32Array([1, 1, 1, 1]);
    const openField = evaluateDitherCell({
      nx: 0.62,
      ny: 0.28,
      col: 10,
      row: 4,
      phase: 0,
      subtle: false,
      grid,
      gridWidth: 2,
      gridHeight: 2,
    });
    const topBreadcrumbs = evaluateDitherCell({
      nx: 0.2,
      ny: 0.05,
      col: 2,
      row: 1,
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
    const nearBottom = evaluateDitherCell({
      nx: 0.8,
      ny: 0.93,
      col: 10,
      row: 11,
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

    expect(openField).toBeGreaterThan(topBreadcrumbs);
    expect(openField).toBeGreaterThan(titleZone);
    expect(nearBottom).toBe(0);
    expect(bottomSeam).toBe(0);
  });

  it("supports full-bleed mode for the full-screen player without dissolving at the bottom edge", () => {
    const grid = new Float32Array([0.85, 0.85, 0.85, 0.85]);
    const edge = evaluateDitherCell({
      nx: 0.1,
      ny: 0.5,
      col: 2,
      row: 8,
      phase: 0,
      subtle: false,
      fullBleed: true,
      grid,
      gridWidth: 2,
      gridHeight: 2,
    });
    const center = evaluateDitherCell({
      nx: 0.5,
      ny: 0.48,
      col: 8,
      row: 8,
      phase: 0,
      subtle: false,
      fullBleed: true,
      grid,
      gridWidth: 2,
      gridHeight: 2,
    });

    expect(edge).toBeGreaterThan(center);
    expect(edge).toBeGreaterThan(0.5);
  });

  it("responds to bass/kick audio energy and settles back to zero when paused", () => {
    const bins = new Uint8Array(256);
    bins.fill(230, 0, 4); // loud sub/bass hit
    bins.fill(120, 4, 30); // moderate mids
    bins.fill(180, 30, 140); // bright highs

    const raw = readAnalyserBands(bins);
    expect(raw.bass).toBeGreaterThan(0.85);
    expect(raw.high).toBeGreaterThan(0.65);

    const env = createDitherEnvelope();
    stepDitherEnvelope(env, raw, 16.67);
    const hit = stepDitherEnvelope(env, raw, 16.67);
    expect(hit.bass).toBeGreaterThan(0.3);
    expect(hit.kick).toBeGreaterThan(0.3);

    const grid = new Float32Array([0.5, 0.5, 0.5, 0.5]);
    const resting = evaluateDitherCell({
      nx: 0.65,
      ny: 0.25,
      col: 10,
      row: 4,
      phase: 0,
      subtle: false,
      grid,
      gridWidth: 2,
      gridHeight: 2,
    });
    const energized = evaluateDitherCell({
      nx: 0.65,
      ny: 0.25,
      col: 10,
      row: 4,
      phase: 0,
      subtle: false,
      audio: hit,
      grid,
      gridWidth: 2,
      gridHeight: 2,
    });
    expect(energized).toBeGreaterThan(resting);

    let settled = false;
    for (let i = 0; i < 200 && !settled; i++) {
      settled = fadeDitherEnvelope(env, 33).settled;
    }
    expect(settled).toBe(true);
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
