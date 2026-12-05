import { describe, expect, it } from "bun:test";
import {
  binPixels,
  CHROMA_FLOOR,
  rgbToOklch,
  scorePaletteBins,
  srgbToLin,
} from "./palette.js";

describe("srgbToLin", () => {
  it("maps black, white, and the linear-segment knee accurately", () => {
    expect(srgbToLin(0)).toBe(0);
    expect(srgbToLin(1)).toBe(1);
    expect(srgbToLin(0.04045)).toBeCloseTo(0.04045 / 12.92, 6);
    expect(srgbToLin(0.5)).toBeCloseTo(0.214041, 5);
  });
});

describe("rgbToOklch", () => {
  it("keeps pure greyscale near zero chroma", () => {
    const black = rgbToOklch(0, 0, 0);
    const mid = rgbToOklch(128, 128, 128);
    const white = rgbToOklch(255, 255, 255);

    expect(black.L).toBeCloseTo(0, 4);
    expect(mid.L).toBeGreaterThan(0.5);
    expect(mid.L).toBeLessThan(0.7);
    expect(white.L).toBeCloseTo(1, 4);
    expect(black.C).toBeLessThan(1e-4);
    expect(mid.C).toBeLessThan(1e-4);
    expect(white.C).toBeLessThan(1e-4);
  });

  it("places sRGB primaries in distinct OkLCH hue regions with positive chroma", () => {
    const red = rgbToOklch(255, 0, 0);
    const green = rgbToOklch(0, 255, 0);
    const blue = rgbToOklch(0, 0, 255);

    expect(red.C).toBeGreaterThan(0.2);
    expect(green.C).toBeGreaterThan(0.2);
    expect(blue.C).toBeGreaterThan(0.2);
    expect(red.h).toBeGreaterThan(20);
    expect(red.h).toBeLessThan(40);
    expect(green.h).toBeGreaterThan(135);
    expect(green.h).toBeLessThan(155);
    expect(blue.h).toBeGreaterThan(255);
    expect(blue.h).toBeLessThan(275);
  });
});

describe("binPixels", () => {
  it("groups close RGB pixels into one averaged bin across 3- and 4-channel buffers", () => {
    const rgb = new Uint8Array([100, 50, 200, 100, 50, 200, 20, 20, 20]);
    const rgbBins = binPixels(rgb, 3, 2);
    expect(rgbBins).toHaveLength(2);
    expect(rgbBins.find((b) => b.r === 100)?.count).toBe(2);
    expect(rgbBins.find((b) => b.r === 20)?.count).toBe(1);

    const rgba = new Uint8ClampedArray([
      220, 40, 40, 255, 222, 42, 42, 255, 40, 60, 220, 255,
    ]);
    const rgbaBins = binPixels(rgba, 4, 8);
    expect(rgbaBins).toHaveLength(2);
    const redBin = rgbaBins.find((b) => b.r > 200)!;
    expect(redBin.count).toBe(2);
    expect(redBin.r).toBe(221);
    expect(redBin.g).toBe(41);
    expect(redBin.b).toBe(41);
  });

  it("ignores transparent RGBA pixels (alpha < 128) and rejects invalid channel counts", () => {
    const rgba = new Uint8ClampedArray([
      // Transparent black pixel (alpha 0) — must be skipped.
      0, 0, 0, 0,
      // Translucent green pixel (alpha 127) — must be skipped.
      0, 255, 0, 127,
      // Opaque red pixel (alpha 128) — included.
      220, 40, 40, 128,
    ]);
    const bins = binPixels(rgba, 4, 2);
    expect(bins).toEqual([{ r: 220, g: 40, b: 40, count: 1 }]);

    const scored = scorePaletteBins(rgba, { channels: 4 });
    expect(scored).toHaveLength(1);
    expect(scored[0]!.share).toBeCloseTo(1, 6);

    const allTransparent = new Uint8ClampedArray([255, 0, 0, 0, 0, 255, 0, 50]);
    expect(scorePaletteBins(allTransparent, { channels: 4 })).toEqual([]);

    expect(() => binPixels(rgba, 0)).toThrow(RangeError);
    expect(() => binPixels(rgba, -4)).toThrow(RangeError);
    expect(() => binPixels(rgba, 2)).toThrow(RangeError);
    expect(() => binPixels(rgba, 3.5)).toThrow(RangeError);
  });
});

describe("scorePaletteBins", () => {
  it("returns an empty list for empty pixel data", () => {
    expect(scorePaletteBins(new Uint8Array())).toEqual([]);
  });

  it("ranks a smaller chromatic accent above a dominant near-white background", () => {
    // 90 near-white pixels + 10 saturated red pixels (RGBA)
    const data = new Uint8ClampedArray(100 * 4);
    for (let i = 0; i < 90; i++) {
      data[i * 4] = 250;
      data[i * 4 + 1] = 250;
      data[i * 4 + 2] = 250;
      data[i * 4 + 3] = 255;
    }
    for (let i = 90; i < 100; i++) {
      data[i * 4] = 220;
      data[i * 4 + 1] = 40;
      data[i * 4 + 2] = 40;
      data[i * 4 + 3] = 255;
    }

    const scored = scorePaletteBins(data, {
      channels: 4,
      quantiseStep: 8,
      minLightness: 0.1,
      chromaBias: 0.02,
    });
    expect(scored[0]!.C).toBeGreaterThan(CHROMA_FLOOR);
    expect(scored[0]!.r).toBe(220);
    expect(scored[0]!.share).toBeCloseTo(0.1, 6);
  });

  it("penalises near-black bins relative to mid-lightness bins", () => {
    const data = new Uint8Array([
      // 4 near-black pixels (L < 0.12)
      4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4,
      // 1 mid-grey pixel
      128, 128, 128,
    ]);
    const scored = scorePaletteBins(data, {
      channels: 3,
      quantiseStep: 2,
      chromaBias: 0.02,
    });
    expect(scored[0]!.r).toBe(128);
  });
});
