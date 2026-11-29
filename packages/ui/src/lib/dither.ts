/**
 * Pure math helpers for the Marathon-inspired cover-sampled glyph-dither
 * lattice (`· / × ◎ □ ■`). Kept DOM-free so luminance sampling, tier mapping,
 * and procedural fallback are deterministically unit-testable.
 */

export const DITHER_GLYPHS = ["·", "/", "×", "◎", "□", "■"] as const;
export type DitherGlyphTier = 0 | 1 | 2 | 3 | 4 | 5;

export const DITHER_SAMPLE_W = 48;
export const DITHER_SAMPLE_H = 24;

function deterministicHash(x: number, y: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return n - Math.floor(n);
}

/**
 * Downsamples an RGBA pixel buffer (from a small offscreen canvas) into a
 * normalized luminance + contrast-energy grid in `[0, 1]`. Highlights and
 * strong local luminance gradients produce higher energy so real cover art
 * geometry drives the glyph clusters.
 */
export function sampleLuminanceGrid(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): Float32Array {
  const count = width * height;
  const lum = new Float32Array(count);
  let min = 1;
  let max = 0;

  for (let i = 0; i < count; i++) {
    const o = i * 4;
    const r = (rgba[o] ?? 0) / 255;
    const g = (rgba[o + 1] ?? 0) / 255;
    const b = (rgba[o + 2] ?? 0) / 255;
    const a = (rgba[o + 3] ?? 255) / 255;
    // Rec. 709 perceived luminance, weighted by alpha
    const y = (0.2126 * r + 0.7152 * g + 0.0722 * b) * a;
    lum[i] = y;
    if (y < min) min = y;
    if (y > max) max = y;
  }

  // Gently stretch dynamic range so low-key dark covers still yield readable glyph structure
  const span = Math.max(0.18, max - min);
  const out = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    out[i] = Math.min(1, Math.max(0, ((lum[i] ?? 0) - min) / span));
  }
  return out;
}

/**
 * Procedural organic energy lobes used when no cover image is present or when
 * cover decoding is unavailable. Matches the upper-right composition and calm
 * title zone of the approved Marathon v2 concept.
 */
export function proceduralField(
  nx: number,
  ny: number,
  col: number,
  row: number,
  phase = 0
): number {
  const dx1 = (nx - 0.74) * 1.15;
  const dy1 = (ny - 0.24) * 1.45;
  const lobe1 = Math.exp(-(dx1 * dx1 + dy1 * dy1) * 3.4);

  const dx2 = (nx - 0.38) * 1.3;
  const dy2 = (ny - 0.14) * 1.9;
  const lobe2 = Math.exp(-(dx2 * dx2 + dy2 * dy2) * 5.2) * 0.7;

  const wave =
    Math.sin(nx * 9.5 + phase) * Math.cos(ny * 7.5 - phase * 0.7) * 0.12;
  const jitter = (deterministicHash(col, row) - 0.5) * 0.22;

  return Math.max(0, lobe1 + lobe2 + wave + jitter);
}

/**
 * Computes the final shaped dither value for one lattice cell at normalized
 * `(nx, ny)` in `[0, 1]`, combining either a sampled cover grid or the
 * procedural fallback with:
 * - calmer bottom-left title zone so `<h1>` keeps WCAG AA+ legibility,
 * - vertical dissolve into `--paper` toward the bottom seam,
 * - subtle density scaling for `data-dither="subtle"`.
 */
export function evaluateDitherCell(options: {
  nx: number;
  ny: number;
  col: number;
  row: number;
  phase: number;
  subtle: boolean;
  grid: Float32Array | null;
  gridWidth: number;
  gridHeight: number;
}): number {
  const { nx, ny, col, row, phase, subtle, grid, gridWidth, gridHeight } =
    options;

  let raw: number;
  if (grid && gridWidth > 0 && gridHeight > 0) {
    const gx = Math.min(gridWidth - 1, Math.max(0, Math.floor(nx * gridWidth)));
    const gy = Math.min(
      gridHeight - 1,
      Math.max(0, Math.floor(ny * gridHeight))
    );
    const sample = grid[gy * gridWidth + gx] ?? 0;
    const ripple =
      Math.sin(nx * 8.5 + phase) * Math.cos(ny * 6.5 - phase * 0.6) * 0.08;
    const jitter = (deterministicHash(col, row) - 0.5) * 0.16;
    // Slight upper-right weight so the matrix drapes naturally around the title and barcode
    const spatialBias = 0.65 + 0.45 * nx;
    raw = (sample * spatialBias + ripple + jitter) * 0.95;
  } else {
    raw = proceduralField(nx, ny, col, row, phase);
  }

  // Keep the bottom-left title zone calmer for display typography legibility
  const titleCalm = nx < 0.54 && ny > 0.36 ? 0.38 : 1.0;
  // Vertical dissolve into paper near the bottom edge
  const verticalDissolve = Math.max(0, 1 - Math.pow(ny, 2.15));

  let val = raw * titleCalm * verticalDissolve;
  if (subtle) val *= 0.62;
  return Math.max(0, val);
}

/**
 * Maps a shaped cell intensity onto one of the 6 Marathon glyph tiers
 * (`0` = `·`, `1` = `/`, `2` = `×`, `3` = `◎`, `4` = `□`, `5` = `■`),
 * or `-1` when below the visible threshold.
 */
export function glyphTierFor(value: number): DitherGlyphTier | -1 {
  if (value < 0.14) return -1;
  if (value < 0.26) return 0;
  if (value < 0.39) return 1;
  if (value < 0.54) return 2;
  if (value < 0.69) return 3;
  if (value < 0.84) return 4;
  return 5;
}
