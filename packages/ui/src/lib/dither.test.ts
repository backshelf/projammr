import { describe, expect, it } from "bun:test";

import {
  buildDitherGridCache,
  createDitherEnvelope,
  DITHER_GLYPHS,
  ditherFrameParams,
  evaluateCachedCell,
  fadeDitherEnvelope,
  fillDitherWaveTables,
  glyphTierFor,
  IDLE_AUDIO_ENERGY,
  proceduralField,
  readAnalyserBands,
  sampleLuminanceGrid,
  stepDitherEnvelope,
  type DitherAudioEnergy,
} from "./dither";

function evalAt({
  nx,
  ny,
  cols = 100,
  rows = 100,
  phase = 0,
  subtle = false,
  fullBleed = false,
  audio = IDLE_AUDIO_ENERGY,
  grid,
  gridWidth = 0,
  gridHeight = 0,
}: {
  nx: number;
  ny: number;
  cols?: number;
  rows?: number;
  phase?: number;
  subtle?: boolean;
  fullBleed?: boolean;
  audio?: DitherAudioEnergy;
  grid: Float32Array | null;
  gridWidth?: number;
  gridHeight?: number;
}) {
  const cache = buildDitherGridCache(
    cols,
    rows,
    grid,
    subtle,
    fullBleed,
    gridWidth,
    gridHeight
  );
  fillDitherWaveTables(cache, phase);
  const col = Math.min(cols - 1, Math.max(0, Math.round(nx * cols)));
  const row = Math.min(rows - 1, Math.max(0, Math.round(ny * rows)));
  return evaluateCachedCell(
    cache,
    col,
    row,
    Math.floor(phase * 3),
    ditherFrameParams(audio, cache.hasGrid)
  );
}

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
    const rgba = new Uint8ClampedArray([0, 0, 0, 255, 255, 255, 255, 255]);
    const grid = sampleLuminanceGrid(rgba, 2, 1);
    expect(grid.length).toBe(2);
    expect(grid[0]).toBe(0);
    expect(grid[1]).toBe(1);
  });

  it("calms the top breadcrumb strip, bottom-left title zone, and dissolves to zero at the bottom seam", () => {
    const grid = new Float32Array([1, 1, 1, 1]);
    const openField = evalAt({
      nx: 0.62,
      ny: 0.28,
      grid,
      gridWidth: 2,
      gridHeight: 2,
    });
    const topBreadcrumbs = evalAt({
      nx: 0.2,
      ny: 0.05,
      grid,
      gridWidth: 2,
      gridHeight: 2,
    });
    const titleZone = evalAt({
      nx: 0.2,
      ny: 0.55,
      grid,
      gridWidth: 2,
      gridHeight: 2,
    });
    const nearBottom = evalAt({
      nx: 0.8,
      ny: 0.93,
      grid,
      gridWidth: 2,
      gridHeight: 2,
    });
    const bottomSeam = evalAt({
      nx: 0.8,
      ny: 1.0,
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
    const edge = evalAt({
      nx: 0.1,
      ny: 0.5,
      fullBleed: true,
      grid,
      gridWidth: 2,
      gridHeight: 2,
    });
    const center = evalAt({
      nx: 0.5,
      ny: 0.48,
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
    bins.fill(230, 0, 4);
    bins.fill(120, 4, 30);
    bins.fill(180, 30, 140);

    const raw = readAnalyserBands(bins);
    expect(raw.bass).toBeGreaterThan(0.85);
    expect(raw.high).toBeGreaterThan(0.65);

    const env = createDitherEnvelope();
    stepDitherEnvelope(env, raw, 16.67);
    const hit = stepDitherEnvelope(env, raw, 16.67);
    expect(hit.bass).toBeGreaterThan(0.3);
    expect(hit.kick).toBeGreaterThan(0.3);

    const grid = new Float32Array([0.5, 0.5, 0.5, 0.5]);
    const resting = evalAt({
      nx: 0.65,
      ny: 0.25,
      grid,
      gridWidth: 2,
      gridHeight: 2,
    });
    const energized = evalAt({
      nx: 0.65,
      ny: 0.25,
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
    const full = evalAt({ nx: 0.74, ny: 0.24, grid: null });
    const subtle = evalAt({ nx: 0.74, ny: 0.24, subtle: true, grid: null });

    expect(proceduralField(0.74, 0.24, 12, 4, 0)).toBeGreaterThan(0.5);
    expect(full).toBeGreaterThan(subtle);
    expect(subtle).toBeCloseTo(full * 0.62, 5);
  });
});
