/** The widths the glyph lattice is drawn at, narrowest first. The app redraws
 * its lattice for the page's width, so its glyphs are always one size; a page
 * with no script picks the nearest of these instead and scales it to fit
 * (site.css, `.site-dither`), which keeps the glyphs within a quarter of it. */
export const DITHER_SIZES = {
  phone: { width: 430, height: 520 },
  stack: { width: 1024, height: 800 },
  page: { width: 1440, height: 840 },
  wide: { width: 1920, height: 1080 },
  ultra: { width: 2560, height: 1320 },
} as const;

export type DitherSize = keyof typeof DITHER_SIZES;
