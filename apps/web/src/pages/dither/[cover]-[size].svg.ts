import { join } from "node:path";

import {
  DITHER_SAMPLE_H,
  DITHER_SAMPLE_W,
  sampleLuminanceGrid,
} from "@workspace/ui/lib/dither";
import { ditherSvg } from "@workspace/ui/lib/dither-svg";
import type { APIRoute, GetStaticPaths } from "astro";
import sharp from "sharp";

import { COVERS, type CoverKey } from "@/data/covers";
import { DITHER_SIZES, type DitherSize } from "@/data/dither";

export const getStaticPaths = (() =>
  Object.keys(COVERS).flatMap((cover) =>
    Object.keys(DITHER_SIZES).map((size) => ({ params: { cover, size } }))
  )) satisfies GetStaticPaths;

/** A cover's glyph lattice, sampled from the cover as the app samples it: the
 * whole image stretched onto a small grid. */
export const GET: APIRoute = async ({ params }) => {
  const cover = params.cover as CoverKey;
  const size = params.size as DitherSize;
  const pixels = await sharp(
    join(process.cwd(), "src/assets/covers", `${cover}.jpg`)
  )
    .resize(DITHER_SAMPLE_W, DITHER_SAMPLE_H, { fit: "fill" })
    .ensureAlpha()
    .raw()
    .toBuffer();
  const grid = sampleLuminanceGrid(
    new Uint8ClampedArray(pixels),
    DITHER_SAMPLE_W,
    DITHER_SAMPLE_H
  );
  return new Response(ditherSvg(grid, DITHER_SIZES[size]), {
    headers: { "Content-Type": "image/svg+xml" },
  });
};
