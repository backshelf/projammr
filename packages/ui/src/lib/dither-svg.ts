import {
  buildDitherGridCache,
  DITHER_ALPHA_BUCKETS,
  DITHER_CELL,
  DITHER_GLYPH_SIZE,
  type DitherGlyphTier,
  ditherAlphaBucket,
  ditherBucketAlpha,
  ditherFrameParams,
  evaluateCachedCell,
  fillDitherWaveTables,
  glyphTierFor,
  IDLE_AUDIO_ENERGY,
} from "@workspace/ui/lib/dither";

const px = (value: number) => String(Number(value.toFixed(1)));

const square = (cx: number, cy: number, side: number) =>
  `M${px(cx - side / 2)} ${px(cy - side / 2)}h${side}v${side}h${-side}z`;

const G = DITHER_GLYPH_SIZE;

/** Each glyph's path about a cell's centre, as the outline it strokes and the
 * shape it fills. */
const GLYPHS: Record<
  DitherGlyphTier,
  (cx: number, cy: number) => { stroke?: string; fill?: string }
> = {
  0: (cx, cy) => ({ fill: square(cx, cy, G.dot) }),
  1: (cx, cy) => ({
    stroke: `M${px(cx - G.slash)} ${px(cy + G.slash)}l${2 * G.slash} ${-2 * G.slash}`,
  }),
  2: (cx, cy) => ({
    stroke:
      `M${px(cx - G.cross)} ${px(cy - G.cross)}l${2 * G.cross} ${2 * G.cross}` +
      `m0 ${-2 * G.cross}l${-2 * G.cross} ${2 * G.cross}`,
  }),
  3: (cx, cy) => ({
    stroke:
      `M${px(cx - G.ring)} ${px(cy)}a${G.ring} ${G.ring} 0 1 0 ${2 * G.ring} 0` +
      `a${G.ring} ${G.ring} 0 1 0 ${-2 * G.ring} 0`,
    fill: square(cx, cy, G.core),
  }),
  4: (cx, cy) => ({ stroke: square(cx, cy, G.square) }),
  5: (cx, cy) => ({ fill: square(cx, cy, G.block) }),
};

/**
 * The masthead's glyph lattice at rest, as an SVG for a page that ships no
 * script: the cells, tiers, opacities and glyphs `MastheadDither` draws with
 * nothing playing, from the same `sampleLuminanceGrid` of the cover. Drawn in
 * white at the dark theme's opacities, to be used as a mask over `--art`.
 */
export function ditherSvg(
  grid: Float32Array,
  { width, height }: { width: number; height: number }
): string {
  const cols = Math.ceil(width / DITHER_CELL);
  const rows = Math.ceil(height / DITHER_CELL);
  const cache = buildDitherGridCache(cols, rows, grid, false, false);
  const params = ditherFrameParams(IDLE_AUDIO_ENERGY, true);
  fillDitherWaveTables(cache, 0);

  const buckets = Array.from({ length: DITHER_ALPHA_BUCKETS }, () => ({
    stroke: "",
    fill: "",
  }));
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const value = evaluateCachedCell(cache, col, row, 0, params);
      const tier = glyphTierFor(value);
      if (tier === -1) continue;
      const glyph = GLYPHS[tier](
        (col + 0.5) * DITHER_CELL,
        (row + 0.5) * DITHER_CELL
      );
      const bucket = buckets[ditherAlphaBucket(value, true)]!;
      bucket.stroke += glyph.stroke ?? "";
      bucket.fill += glyph.fill ?? "";
    }
  }

  const paths = buckets
    .map(({ stroke, fill }, i) => {
      if (!stroke && !fill) return "";
      const alpha = ditherBucketAlpha(i, true).toFixed(2);
      return (
        `<g opacity="${alpha}">` +
        (stroke && `<path d="${stroke}" fill="none" stroke="#fff"/>`) +
        (fill && `<path d="${fill}" fill="#fff"/>`) +
        "</g>"
      );
    })
    .join("");
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" ` +
    `width="${width}" height="${height}" stroke-width="${G.stroke}">${paths}</svg>`
  );
}
