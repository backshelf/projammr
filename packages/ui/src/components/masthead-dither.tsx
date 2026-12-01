"use client";

import { useAppearance } from "@workspace/ui/lib/appearance";
import { isCoarsePointer } from "@workspace/ui/hooks/use-coarse-pointer";
import {
  configureDitherAnalyser,
  createDitherEnvelope,
  DITHER_SAMPLE_H,
  DITHER_SAMPLE_W,
  type DitherAudioEnergy,
  evaluateDitherCell,
  fadeDitherEnvelope,
  glyphTierFor,
  IDLE_AUDIO_ENERGY,
  readAnalyserBands,
  sampleLuminanceGrid,
  stepDitherEnvelope,
} from "@workspace/ui/lib/dither";
import { useReducedMotion } from "@workspace/ui/lib/motion";
import { cn } from "@workspace/ui/lib/utils";
import { useEffect, useRef } from "react";

export interface MastheadDitherProps {
  /** Same-origin cover artwork URL (media route, share cover route, or Tauri local art URL). */
  imageUrl?: string | null;
  /** Compact density for narrower surfaces such as the dit menu bar panel. */
  compact?: boolean;
  /** Full-viewport backdrop mode (e.g. NowPlaying full-screen player). */
  fullBleed?: boolean;
  /** Live Web Audio analyser node driving bass/mid/high/kick reactivity while playing. */
  analyser?: AnalyserNode | null;
  /** Pre-computed frequency-band sampler used when Web Audio is bypassed (e.g. mobile lock-screen-safe playback). */
  sampleBands?:
    (() => { bass: number; mid: number; high: number } | null) | null;
  /** Whether audio is currently playing for this surface. */
  playing?: boolean;
  /** Allows callers to pause the animation loop while the surface is dimmed or hidden behind another view. */
  active?: boolean;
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
  fullBleed: boolean,
  phase: number,
  audio: DitherAudioEnergy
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

  const cell = compact ? 10 : fullBleed ? (subtle ? 18 : 15) : subtle ? 14 : 12;
  const cols = Math.ceil(width / cell);
  const rows = Math.ceil(height / cell);
  const [r, g, b] = rgb;
  const strokeW = compact ? 1.05 : fullBleed ? 1.25 : 1.2;
  const kickScale = 1 + audio.kick * 0.16;
  const alphaBoost = audio.bass * 0.12 + audio.kick * 0.1;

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
        fullBleed,
        audio,
        grid,
        gridWidth: grid ? DITHER_SAMPLE_W : 0,
        gridHeight: grid ? DITHER_SAMPLE_H : 0,
      });

      const tier = glyphTierFor(val);
      if (tier === -1) continue;

      const alpha = dark
        ? Math.min(0.8, 0.12 + val * 0.56 + alphaBoost)
        : Math.min(0.62, 0.1 + val * 0.42 + alphaBoost * 0.8);
      const color = `rgba(${r},${g},${b},${alpha.toFixed(2)})`;
      ctx.strokeStyle = color;
      ctx.fillStyle = color;

      const cx = col * cell + cell * 0.5;
      const cy = row * cell + cell * 0.5;
      const scale = (compact ? 0.82 : fullBleed ? 1.08 : 1) * kickScale;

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
 * the masthead or full-screen player artwork field. Downsamples the active
 * cover image onto a cached `48×24` offscreen canvas (falling back seamlessly
 * to procedural organic lobes when no cover is available), tints strictly in
 * `--art`, and reacts live to Web Audio `AnalyserNode` bands (bass, mid, high,
 * kick transients) while playing. Settles smoothly to a still halftone when
 * paused or under reduced motion / `data-ambient="off"`.
 */
export function MastheadDither({
  imageUrl,
  compact = false,
  fullBleed = false,
  analyser = null,
  sampleBands = null,
  playing = false,
  active = true,
  className,
}: MastheadDitherProps) {
  const ditherMode = useAppearance("dither");
  const ambientMode = useAppearance("ambient");
  const reducedMotion = useReducedMotion();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const gridRef = useRef<Float32Array | null>(
    imageUrl ? (luminanceCache.get(imageUrl) ?? null) : null
  );
  const envelopeRef = useRef(createDitherEnvelope());
  const phaseRef = useRef(0);
  const visibleRef = useRef(true);
  const styleRef = useRef<{ dark: boolean; rgb: [number, number, number] }>({
    dark: true,
    rgb: [180, 180, 180],
  });

  // Load and cache cover artwork luminance grid when imageUrl changes.
  useEffect(() => {
    if (ditherMode === "off") return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    let cancelled = false;
    const subtle = ditherMode === "subtle";

    const syncStyleAndDraw = () => {
      if (cancelled) return;
      styleRef.current = {
        dark: document.documentElement.classList.contains("dark"),
        rgb: readArtRgb(canvas),
      };
      drawGlyphMatrix(
        canvas,
        gridRef.current,
        styleRef.current.rgb,
        styleRef.current.dark,
        subtle,
        compact,
        fullBleed,
        phaseRef.current,
        IDLE_AUDIO_ENERGY
      );
    };

    if (!imageUrl) {
      gridRef.current = null;
      syncStyleAndDraw();
    } else if (luminanceCache.has(imageUrl)) {
      gridRef.current = luminanceCache.get(imageUrl) ?? null;
      syncStyleAndDraw();
    } else {
      gridRef.current = null;
      syncStyleAndDraw();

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
            syncStyleAndDraw();
          }
        } catch {
          // Cross-origin or decoding fallback: stay on procedural organic lobes
        }
      };
      img.src = imageUrl;
    }

    const ro = new ResizeObserver(() => syncStyleAndDraw());
    ro.observe(canvas);

    const rootObserver = new MutationObserver(() => syncStyleAndDraw());
    rootObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "data-dither", "data-ambient"],
    });

    const parent = canvas.parentElement;
    const parentObserver = parent
      ? new MutationObserver(() => syncStyleAndDraw())
      : null;
    if (parent && parentObserver) {
      parentObserver.observe(parent, {
        attributes: true,
        attributeFilter: ["style"],
      });
    }

    const io =
      typeof IntersectionObserver !== "undefined"
        ? new IntersectionObserver((entries) => {
            const entry = entries[0];
            if (entry) visibleRef.current = entry.isIntersecting;
          })
        : null;
    io?.observe(canvas);

    return () => {
      cancelled = true;
      ro.disconnect();
      rootObserver.disconnect();
      parentObserver?.disconnect();
      io?.disconnect();
    };
  }, [imageUrl, ditherMode, compact, fullBleed]);

  // Audio-reactive rAF loop driven by Web Audio AnalyserNode or pre-computed
  // band envelope when playing; eases smoothly back to resting stillness on
  // pause and stops when settled.
  useEffect(() => {
    if (ditherMode === "off") return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    const subtle = ditherMode === "subtle";
    const allowMotion = !reducedMotion && ambientMode !== "off";

    if (!allowMotion || !active || (!analyser && !sampleBands)) {
      drawGlyphMatrix(
        canvas,
        gridRef.current,
        styleRef.current.rgb,
        styleRef.current.dark,
        subtle,
        compact,
        fullBleed,
        phaseRef.current,
        IDLE_AUDIO_ENERGY
      );
      return;
    }

    if (playing && analyser) {
      // Align with LavaField's FFT configuration so both readers share one node cleanly.
      configureDitherAnalyser(analyser);
    }

    const bins =
      playing && analyser ? new Uint8Array(analyser.frequencyBinCount) : null;
    const minFrameMs = isCoarsePointer() ? 40 : fullBleed ? 20 : 28;
    let rafId = 0;
    let lastTick = performance.now();
    let lastDraw = 0;

    const tick = (now: number) => {
      const dt = Math.max(0, now - lastTick);
      lastTick = now;

      if (document.hidden) {
        rafId = window.requestAnimationFrame(tick);
        return;
      }

      let energy: DitherAudioEnergy;
      let settled = false;

      if (playing && (bins || sampleBands)) {
        const raw =
          bins && analyser
            ? (analyser.getByteFrequencyData(bins), readAnalyserBands(bins))
            : (sampleBands?.() ?? null);
        if (raw) {
          energy = stepDitherEnvelope(envelopeRef.current, raw, dt);
          phaseRef.current =
            (phaseRef.current +
              dt * (0.00045 + energy.mid * 0.0024 + energy.kick * 0.004)) %
            (Math.PI * 200);
        } else {
          const res = fadeDitherEnvelope(envelopeRef.current, dt);
          energy = res.energy;
          settled = res.settled;
        }
      } else {
        const res = fadeDitherEnvelope(envelopeRef.current, dt);
        energy = res.energy;
        settled = res.settled;
      }

      if (visibleRef.current && (now - lastDraw >= minFrameMs || settled)) {
        lastDraw = now;
        drawGlyphMatrix(
          canvas,
          gridRef.current,
          styleRef.current.rgb,
          styleRef.current.dark,
          subtle,
          compact,
          fullBleed,
          phaseRef.current,
          energy
        );
      }

      if (!settled) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [
    analyser,
    sampleBands,
    playing,
    active,
    ditherMode,
    ambientMode,
    reducedMotion,
    compact,
    fullBleed,
  ]);

  if (ditherMode === "off") return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      data-slot="masthead-dither"
      data-full-bleed={fullBleed ? "" : undefined}
      className={cn(
        "masthead__dither pointer-events-none absolute w-full",
        fullBleed
          ? "inset-0 -z-1 h-full"
          : "inset-x-0 top-0 z-0 h-(--masthead-h,var(--masthead-band))",
        className
      )}
    />
  );
}
