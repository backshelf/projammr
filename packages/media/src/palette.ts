/**
 * Pure OkLCH colour conversion, RGB pixel binning, and chroma-weighted palette
 * scoring shared by the server's cover-accent extractor and the client's
 * multi-colour cover sampler.
 */

/** Below this OkLCH chroma a colour reads as neutral / grey. */
export const CHROMA_FLOOR = 0.04;

export type Oklch = {
  L: number;
  C: number;
  h: number;
};

export type RgbBin = {
  r: number;
  g: number;
  b: number;
  count: number;
};

export type ScoredBin = RgbBin &
  Oklch & {
    share: number;
    score: number;
  };

export type ScoreBinsOptions = {
  /** Bytes per pixel in `data` (3 for RGB, 4 for RGBA). Defaults to `3`. */
  channels?: number;
  /** Bucket width per RGB channel before histogramming. Defaults to `2`. */
  quantiseStep?: number;
  /** Lower OkLCH lightness bound for full scoring weight. Defaults to `0.12`. */
  minLightness?: number;
  /** Upper OkLCH lightness bound for full scoring weight. Defaults to `0.95`. */
  maxLightness?: number;
  /** Constant added to chroma before weighting by `sqrt(share)`. Defaults to `0`. */
  chromaBias?: number;
};

/** Converts an sRGB channel in `[0, 1]` to linear light. */
export function srgbToLin(c: number): number {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/**
 * Converts 8-bit sRGB channels (`0..255`) into Björn Ottosson's OkLCH colour
 * space (https://bottosson.github.io/posts/oklab/).
 */
export function rgbToOklch(r8: number, g8: number, b8: number): Oklch {
  const r = srgbToLin(r8 / 255);
  const g = srgbToLin(g8 / 255);
  const b = srgbToLin(b8 / 255);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const hue = (Math.atan2(B, A) * 180) / Math.PI;
  return { L, C: Math.hypot(A, B), h: (hue + 360) % 360 };
}

/** Minimum alpha (0..255) for an RGBA pixel to contribute to palette bins. */
const ALPHA_THRESHOLD = 128;

/**
 * Bins interleaved RGB/RGBA pixels into a coarse RGB histogram and returns
 * each bin's rounded average colour plus its pixel count. When `channels >= 4`,
 * pixels with alpha below 128 are ignored.
 */
export function binPixels(
  data: Uint8Array | Uint8ClampedArray,
  channels: number,
  quantiseStep = 2
): RgbBin[] {
  if (!Number.isInteger(channels) || channels < 3) {
    throw new RangeError(
      `channels must be an integer >= 3 (got ${String(channels)})`
    );
  }
  if (!Number.isFinite(quantiseStep) || quantiseStep <= 0) {
    throw new RangeError(
      `quantiseStep must be a finite positive number (got ${String(quantiseStep)})`
    );
  }
  const counts = new Map<
    number,
    { r: number; g: number; b: number; n: number }
  >();
  for (let i = 0; i + channels <= data.length; i += channels) {
    if (channels >= 4 && data[i + 3]! < ALPHA_THRESHOLD) continue;
    const r = data[i]!;
    const g = data[i + 1]!;
    const b = data[i + 2]!;
    const key =
      (Math.round(r / quantiseStep) << 16) |
      (Math.round(g / quantiseStep) << 8) |
      Math.round(b / quantiseStep);
    const bin = counts.get(key);
    if (bin) {
      bin.r += r;
      bin.g += g;
      bin.b += b;
      bin.n += 1;
    } else {
      counts.set(key, { r, g, b, n: 1 });
    }
  }
  return [...counts.values()].map((bin) => ({
    r: Math.round(bin.r / bin.n),
    g: Math.round(bin.g / bin.n),
    b: Math.round(bin.b / bin.n),
    count: bin.n,
  }));
}

/**
 * Bins raw pixel data and scores each bin in OkLCH by chroma weighted by the
 * square root of its image share, penalising near-black and near-white bins.
 * Returns bins sorted highest score first.
 */
export function scorePaletteBins(
  data: Uint8Array | Uint8ClampedArray,
  options: ScoreBinsOptions = {}
): ScoredBin[] {
  const {
    channels = 3,
    quantiseStep = 2,
    minLightness = 0.12,
    maxLightness = 0.95,
    chromaBias = 0,
  } = options;

  const bins = binPixels(data, channels, quantiseStep);
  const total = bins.reduce((sum, bin) => sum + bin.count, 0);
  if (total === 0) return [];

  return bins
    .map((bin) => {
      const { L, C, h } = rgbToOklch(bin.r, bin.g, bin.b);
      const share = bin.count / total;
      const usable = L > minLightness && L < maxLightness ? 1 : 0.15;
      const score = (C + chromaBias) * Math.sqrt(share) * usable;
      return { ...bin, L, C, h, share, score };
    })
    .sort((a, b) => b.score - a.score);
}
