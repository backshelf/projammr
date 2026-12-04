/**
 * Samples a handful of visually distinct colours out of a cover image for the
 * now-playing lava field to paint its blobs in. Scores pixel bins via
 * `@workspace/media/palette`, then applies a greedy hue-diversity pass on top
 * so the returned blobs stay visually distinct.
 */

import { CHROMA_FLOOR, scorePaletteBins } from "@workspace/media/palette";

export type PaletteColour = { L: number; C: number; h: number; share: number };

/** Two bins closer than this in OkLCH hue are the same colour mass. */
const HUE_APART = 28;

export function paletteFromPixels(
  data: Uint8ClampedArray,
  count = 5
): PaletteColour[] {
  // RGB channels bucketed to 32 levels (step 8): at 64×64 finer bins are all singletons.
  const scored = scorePaletteBins(data, {
    channels: 4,
    quantiseStep: 8,
    minLightness: 0.1,
    chromaBias: 0.02,
  });

  // Greedy pick: take the best bin, then the best bin not within HUE_APART of
  // any taken chromatic bin. Greys (C below the floor) never block each other
  // on hue, so a grayscale cover still yields `count` tonal masses rather
  // than one.
  const picked: PaletteColour[] = [];
  for (const c of scored) {
    if (picked.length === count) break;
    const clash = picked.some(
      (p) =>
        c.C >= CHROMA_FLOOR &&
        p.C >= CHROMA_FLOOR &&
        Math.min(Math.abs(p.h - c.h), 360 - Math.abs(p.h - c.h)) < HUE_APART
    );
    // Two greys are distinct only by lightness.
    const greyClash =
      c.C < CHROMA_FLOOR &&
      picked.some((p) => p.C < CHROMA_FLOOR && Math.abs(p.L - c.L) < 0.15);
    if (!clash && !greyClash)
      picked.push({ L: c.L, C: c.C, h: c.h, share: c.share });
  }
  // A flat cover may not fill `count`; repeat the winners so every blob has a
  // colour.
  while (picked.length < count && picked.length > 0)
    picked.push(picked[picked.length % picked.length]!);
  return picked;
}

type Context2DLike = {
  drawImage(
    image: CanvasImageSource,
    dx: number,
    dy: number,
    dw: number,
    dh: number
  ): void;
  getImageData(sx: number, sy: number, sw: number, sh: number): ImageData;
};
type CanvasLike = { getContext(id: "2d"): Context2DLike | null };

function makeCanvas(size: number): CanvasLike {
  if (typeof OffscreenCanvas !== "undefined")
    return new OffscreenCanvas(size, size) as unknown as CanvasLike;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  return canvas;
}

const CACHE_LIMIT = 20;
const cache = new Map<string, Promise<PaletteColour[]>>();

/**
 * Draws a cover to a small offscreen canvas and reads its palette back. Every
 * upload goes through the same-origin `/media` proxy, so this never taints
 * the canvas for a same-origin cover; an off-origin `https:` cover can still
 * throw on `getImageData`, which resolves to `[]` — the caller treats that as
 * "draw nothing".
 *
 * The result is cached per URL and shared by every caller, so it depends on
 * the URL and nothing else. A caller that no longer wants the palette by the
 * time it arrives — a cover that changed, a component that unmounted — drops
 * it on its own side; cancelling here would poison the cache entry for
 * everyone who asks for that cover later.
 */
export function loadCoverPalette(url: string): Promise<PaletteColour[]> {
  const cached = cache.get(url);
  if (cached) return cached;

  const promise = new Promise<PaletteColour[]>((resolve) => {
    const image = new Image();
    image.crossOrigin = "anonymous";
    const size = 64;

    const settle = (colours: PaletteColour[]) => resolve(colours);

    image.onload = () => {
      try {
        const canvas = makeCanvas(size);
        const ctx = canvas.getContext("2d");
        if (!ctx) return settle([]);
        ctx.drawImage(image, 0, 0, size, size);
        const { data } = ctx.getImageData(0, 0, size, size);
        settle(paletteFromPixels(data));
      } catch {
        settle([]);
      }
    };
    image.onerror = () => settle([]);
    image.src = url;
  });

  cache.set(url, promise);
  if (cache.size > CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  return promise;
}
