/**
 * Derives a stable accent colour from a cover image so client pages never pay
 * an extraction cost at render.
 *
 * The most frequent colour in a cover is almost always a dark, desaturated
 * background, which makes a muddy accent. Instead this scores each colour bin by
 * chroma weighted by the square root of its share, penalising near-black and
 * near-white bins, then re-normalises the winner to a fixed lightness per theme
 * so contrast is predictable whatever the source looked like.
 */
import { CHROMA_FLOOR, scorePaletteBins } from "@workspace/media/palette";
import sharp from "sharp";

export type Palette = {
  accentHue: number | null;
  accentChroma: number;
  accentHex: string;
  light: string;
  dark: string;
  glowLight: string;
  glowDark: string;
};

const toHex = (r: number, g: number, b: number) =>
  "#" +
  [r, g, b]
    .map((v) => v.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();

function normalise(
  hue: number,
  chroma: number
): Omit<Palette, "accentHue" | "accentChroma" | "accentHex"> {
  const h = hue.toFixed(1);
  return {
    light: `oklch(0.50 ${Math.min(chroma * 1.3, 0.19).toFixed(3)} ${h})`,
    dark: `oklch(0.78 ${Math.min(chroma * 1.25, 0.17).toFixed(3)} ${h})`,
    glowLight: `oklch(0.72 ${Math.min(chroma, 0.14).toFixed(3)} ${h})`,
    glowDark: `oklch(0.45 ${Math.min(chroma, 0.14).toFixed(3)} ${h})`,
  };
}

const GRAYSCALE: Omit<Palette, "accentHue" | "accentChroma" | "accentHex"> = {
  light: "oklch(0.45 0 0)",
  dark: "oklch(0.80 0 0)",
  glowLight: "oklch(0.65 0 0)",
  glowDark: "oklch(0.38 0 0)",
};

export async function extractPalette(input: Buffer | string): Promise<Palette> {
  const { data, info } = await sharp(input)
    .resize(160, 160, { fit: "fill" })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const scored = scorePaletteBins(data, { channels: info.channels });
  const top = scored[0]!;
  const chromatic = top.C > CHROMA_FLOOR;
  const accentHex = toHex(top.r, top.g, top.b);

  return {
    accentHue: chromatic ? top.h : null,
    accentChroma: top.C,
    accentHex,
    ...(chromatic ? normalise(top.h, top.C) : GRAYSCALE),
  };
}
