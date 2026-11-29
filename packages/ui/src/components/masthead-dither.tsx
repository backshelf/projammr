"use client";

import { useAppearance } from "@workspace/ui/lib/appearance";
import {
  DITHER_SAMPLE_H,
  DITHER_SAMPLE_W,
  evaluateDitherCell,
  glyphTierFor,
  sampleLuminanceGrid,
} from "@workspace/ui/lib/dither";
import { useReducedMotion } from "@workspace/ui/lib/motion";
import { cn } from "@workspace/ui/lib/utils";
import { useEffect, useRef } from "react";

export interface MastheadDitherProps {
  /** Same-origin cover artwork URL (media route, share cover route, or Tauri local art URL). */
  imageUrl?: string | null;
  /** Compact density for narrower surfaces such as the dit menu bar panel. */
  compact?: boolean;
  className?: string;
}

const MAX_CACHE = 32;
const luminanceCache = new Map<string, Float32Array>();

function cacheLuminance(url: string, grid: Float32Array) {
  if (luminanceCache.size >= MAX_CACHE) {
    const oldest = luminanceCache.keys().next().value;
    if (oldest !== undefined) luminanceCache.delete(oldest);
  }
  luminanceCache.set(url, grid);
}

/** Reads the computed `--art` colour as RGB `[r, g, b]` by painting onto a 1×1 canvas. */
function readArtRgb(el: HTMLElement): [number, number, number] {
  const art = getComputedStyle(el).getPropertyValue("--art").trim();
  if (!art) return [180, 180, 180];
  try {
    const probe = document.createElement("canvas");
    probe.width = 1;
    probe.height = 1;
    const pctx = probe.getContext("2d", { willReadFrequently: true });
    if (!pctx) return [180, 180, 180];
    pctx.fillStyle = art;
    pctx.fillRect(0, 0, 1, 1);
    const data = pctx.getImageData(0, 0, 1, 1).data;
    return [data[0] ?? 180, data[1] ?? 180, data[2] ?? 180];
  } catch {
    return [180, 180, 180];
  }
}

function drawGlyphMatrix(
  canvas: HTMLCanvasElement,
  grid: Float32Array | null,
  rgb: [number, number, number],
  dark: boolean,
  subtle: boolean,
  compact: boolean,
  phase: number
) {
  const rect = canvas.getBoundingClientRect();
  const width = Math.round(rect.width);
  const height = Math.round(rect.height);
  if (width < 16 || height < 16) return;

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const targetW = Math.round(width * dpr);
  const targetH = Math.round(height * dpr);
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }

  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  const cell = compact ? 10 : subtle ? 14 : 12;
  const cols = Math.ceil(width / cell);
  const rows = Math.ceil(height / cell);
  const [r, g, b] = rgb;
  const strokeW = compact ? 1.05 : 1.2;

  ctx.lineWidth = strokeW;

  for (let row = 0; row < rows; row++) {
    const ny = row / rows;
    for (let col = 0; col < cols; col++) {
      const nx = col / cols;
      const val = evaluateDitherCell({
        nx,
        ny,
        col,
        row,
        phase,
        subtle,
        grid,
        gridWidth: grid ? DITHER_SAMPLE_W : 0,
        gridHeight: grid ? DITHER_SAMPLE_H : 0,
      });

      const tier = glyphTierFor(val);
      if (tier === -1) continue;

      const alpha = dark
        ? Math.min(0.72, 0.12 + val * 0.56)
        : Math.min(0.54, 0.1 + val * 0.42);
      const color = `rgba(${r},${g},${b},${alpha.toFixed(2)})`;
      ctx.strokeStyle = color;
      ctx.fillStyle = color;

      const cx = col * cell + cell * 0.5;
      const cy = row * cell + cell * 0.5;
      const scale = compact ? 0.82 : 1;

      if (tier === 0) {
        // Tier 0: micro dot ·
        const s = 1.5 * scale;
        ctx.fillRect(cx - s * 0.5, cy - s * 0.5, s, s);
      } else if (tier === 1) {
        // Tier 1: diagonal slash /
        const d = 2.3 * scale;
        ctx.beginPath();
        ctx.moveTo(cx - d, cy + d);
        ctx.lineTo(cx + d, cy - d);
        ctx.stroke();
      } else if (tier === 2) {
        // Tier 2: crisp cross ×
        const d = 2.5 * scale;
        ctx.beginPath();
        ctx.moveTo(cx - d, cy - d);
        ctx.lineTo(cx + d, cy + d);
        ctx.moveTo(cx + d, cy - d);
        ctx.lineTo(cx - d, cy + d);
        ctx.stroke();
      } else if (tier === 3) {
        // Tier 3: bullseye ◎
        const rad = 3.0 * scale;
        const dot = 1.6 * scale;
        ctx.beginPath();
        ctx.arc(cx, cy, rad, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillRect(cx - dot * 0.5, cy - dot * 0.5, dot, dot);
      } else if (tier === 4) {
        // Tier 4: hollow square □
        const s = 6.0 * scale;
        ctx.strokeRect(cx - s * 0.5, cy - s * 0.5, s, s);
      } else {
        // Tier 5: solid square ■
        const s = 6.4 * scale;
        ctx.fillRect(cx - s * 0.5, cy - s * 0.5, s, s);
      }
    }
  }
}

/**
 * Cover-sampled Marathon glyph-dither matrix (`· / × ◎ □ ■`) dissolved over
 * the masthead artwork field. Downsamples the active cover image onto a cached
 * `48×24` offscreen canvas (falling back seamlessly to procedural organic
 * lobes when no cover is available), tints strictly in `--art`, and gently
 * modulates while its ancestor carries `data-playing` (respecting
 * `prefers-reduced-motion` and `data-ambient="off"`).
 */
export function MastheadDither({
  imageUrl,
  compact = false,
  className,
}: MastheadDitherProps) {
  const ditherMode = useAppearance("dither");
  const ambientMode = useAppearance("ambient");
  const reducedMotion = useReducedMotion();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const gridRef = useRef<Float32Array | null>(
    imageUrl ? (luminanceCache.get(imageUrl) ?? null) : null
  );

  useEffect(() => {
    if (ditherMode === "off") return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    let cancelled = false;
    let rafId = 0;
    let phase = 0;
    let lastTick = 0;

    const subtle = ditherMode === "subtle";
    const allowMotion = !reducedMotion && ambientMode !== "off";

    const readThemeAndDraw = () => {
      if (cancelled) return;
      const dark = document.documentElement.classList.contains("dark");
      const rgb = readArtRgb(canvas);
      drawGlyphMatrix(
        canvas,
        gridRef.current,
        rgb,
        dark,
        subtle,
        compact,
        phase
      );
    };

    // Sample cover artwork if provided and not yet cached
    if (!imageUrl) {
      gridRef.current = null;
      readThemeAndDraw();
    } else if (luminanceCache.has(imageUrl)) {
      gridRef.current = luminanceCache.get(imageUrl) ?? null;
      readThemeAndDraw();
    } else {
      gridRef.current = null;
      readThemeAndDraw();

      const img = new Image();
      img.decoding = "async";
      img.crossOrigin = "anonymous";
      img.onload = () => {
        if (cancelled) return;
        try {
          const off = document.createElement("canvas");
          off.width = DITHER_SAMPLE_W;
          off.height = DITHER_SAMPLE_H;
          const octx = off.getContext("2d", { willReadFrequently: true });
          if (octx) {
            octx.drawImage(img, 0, 0, DITHER_SAMPLE_W, DITHER_SAMPLE_H);
            const data = octx.getImageData(
              0,
              0,
              DITHER_SAMPLE_W,
              DITHER_SAMPLE_H
            ).data;
            const sampled = sampleLuminanceGrid(
              data,
              DITHER_SAMPLE_W,
              DITHER_SAMPLE_H
            );
            cacheLuminance(imageUrl, sampled);
            gridRef.current = sampled;
            readThemeAndDraw();
          }
        } catch {
          // Cross-origin or decoding fallback: stay on procedural organic lobes
        }
      };
      img.src = imageUrl;
    }

    const ro = new ResizeObserver(() => readThemeAndDraw());
    ro.observe(canvas);

    // Watch root dark-mode class and ancestor style/data-playing changes
    const rootObserver = new MutationObserver(() => readThemeAndDraw());
    rootObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "style"],
    });

    const playHost =
      canvas.closest<HTMLElement>("[style*='--art-light'], .art-scope") ??
      canvas.parentElement;
    const isPlaying = () => Boolean(canvas.closest("[data-playing]"));

    const tick = (now: number) => {
      if (cancelled || !allowMotion || !isPlaying()) {
        rafId = 0;
        return;
      }
      // Low-rate gentle breath (~12fps, <0.2Hz drift) — zero flashing, low CPU
      if (now - lastTick >= 84) {
        lastTick = now;
        phase += 0.045;
        readThemeAndDraw();
      }
      rafId = window.requestAnimationFrame(tick);
    };

    const syncPlayback = () => {
      if (allowMotion && isPlaying()) {
        if (rafId === 0) rafId = window.requestAnimationFrame(tick);
      } else if (rafId !== 0) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    const hostObserver = new MutationObserver(() => {
      readThemeAndDraw();
      syncPlayback();
    });
    if (playHost) {
      hostObserver.observe(playHost, {
        attributes: true,
        attributeFilter: ["style", "data-playing"],
      });
    }
    syncPlayback();

    return () => {
      cancelled = true;
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
      ro.disconnect();
      rootObserver.disconnect();
      hostObserver.disconnect();
    };
  }, [imageUrl, ditherMode, ambientMode, reducedMotion, compact]);

  if (ditherMode === "off") return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      data-slot="masthead-dither"
      className={cn(
        "masthead__dither pointer-events-none absolute inset-x-0 top-0 z-0 h-(--masthead-h,var(--masthead-band)) w-full",
        className
      )}
    />
  );
}
