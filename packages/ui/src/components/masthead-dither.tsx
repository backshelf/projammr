"use client";

import { useAppearance } from "@workspace/ui/lib/appearance";
import { isCoarsePointer } from "@workspace/ui/hooks/use-coarse-pointer";
import {
  buildDitherGridCache,
  configureDitherAnalyser,
  createDitherEnvelope,
  DITHER_SAMPLE_H,
  DITHER_SAMPLE_W,
  type DitherAudioEnergy,
  type DitherGridCache,
  fadeDitherEnvelope,
  fastSparkleHash,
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

const ALPHA_BUCKETS = 8;

/** Reusable per-bucket cell lists so animated draws allocate zero objects or strings. */
interface DrawScratch {
  capacity: number;
  cx: Float32Array[];
  cy: Float32Array[];
  tier: Uint8Array[];
  len: Int32Array;
}

function createDrawScratch(capacity = 0): DrawScratch {
  return {
    capacity,
    cx: Array.from({ length: ALPHA_BUCKETS }, () => new Float32Array(capacity)),
    cy: Array.from({ length: ALPHA_BUCKETS }, () => new Float32Array(capacity)),
    tier: Array.from({ length: ALPHA_BUCKETS }, () => new Uint8Array(capacity)),
    len: new Int32Array(ALPHA_BUCKETS),
  };
}

function ensureScratch(scratch: DrawScratch, cells: number): DrawScratch {
  if (scratch.capacity >= cells) return scratch;
  const next = createDrawScratch(cells);
  scratch.capacity = next.capacity;
  scratch.cx = next.cx;
  scratch.cy = next.cy;
  scratch.tier = next.tier;
  scratch.len = next.len;
  return scratch;
}

function buildAlphaPalette(
  rgb: [number, number, number],
  dark: boolean
): string[] {
  const [r, g, b] = rgb;
  const lo = dark ? 0.14 : 0.11;
  const hi = dark ? 0.8 : 0.62;
  const span = hi - lo;
  return Array.from({ length: ALPHA_BUCKETS }, (_, i) => {
    const a = lo + ((i + 0.5) / ALPHA_BUCKETS) * span;
    return `rgba(${r},${g},${b},${a.toFixed(2)})`;
  });
}

function drawGlyphMatrix(
  canvas: HTMLCanvasElement,
  size: { width: number; height: number },
  cacheRef: { current: DitherGridCache | null },
  scratch: DrawScratch,
  grid: Float32Array | null,
  palette: string[],
  dark: boolean,
  subtle: boolean,
  compact: boolean,
  fullBleed: boolean,
  phase: number,
  audio: DitherAudioEnergy
) {
  let { width, height } = size;
  if (width < 16 || height < 16) {
    const rect = canvas.getBoundingClientRect();
    width = Math.round(rect.width);
    height = Math.round(rect.height);
    size.width = width;
    size.height = height;
    if (width < 16 || height < 16) return;
  }

  // Full-bleed backdrops sit behind scrims and covers, so 1x backing resolution
  // cuts Retina GPU texture upload bandwidth 4x with no perceptible loss.
  const dpr = fullBleed ? 1 : Math.min(window.devicePixelRatio || 1, 1.5);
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

  let cache = cacheRef.current;
  if (
    !cache ||
    cache.cols !== cols ||
    cache.rows !== rows ||
    cache.grid !== grid ||
    cache.subtle !== subtle ||
    cache.fullBleed !== fullBleed
  ) {
    cache = buildDitherGridCache(cols, rows, grid, subtle, fullBleed);
    cacheRef.current = cache;
  }

  const totalCells = cols * rows;
  ensureScratch(scratch, totalCells);
  scratch.len.fill(0);

  const { base, jitter, weight, sinCol, cosRow, hasGrid } = cache;
  const xFreq = hasGrid ? 8.5 : 9.5;
  const yFreq = hasGrid ? 6.5 : 7.5;
  const yPhaseScale = hasGrid ? 0.6 : 0.7;
  for (let col = 0; col < cols; col++) {
    sinCol[col] = Math.sin((col / cols) * xFreq + phase);
  }
  for (let row = 0; row < rows; row++) {
    cosRow[row] = Math.cos((row / rows) * yFreq - phase * yPhaseScale);
  }

  const bassBoost = 1 + audio.bass * 0.38 + audio.kick * 0.42;
  const waveAmp = hasGrid ? 0.04 + audio.mid * 0.22 + audio.kick * 0.08 : 0.12;
  const hasSparkle = audio.high > 0.02;
  const phaseStep = Math.floor(phase * 3);
  const sparkleGain = audio.high * 0.24;
  const alphaBoost = audio.bass * 0.12 + audio.kick * 0.1;
  const loAlpha = dark ? 0.14 : 0.11;
  const invSpan = ALPHA_BUCKETS / (dark ? 0.8 - loAlpha : 0.62 - loAlpha);
  const halfCell = cell * 0.5;

  for (let row = 0; row < rows; row++) {
    const cy = row * cell + halfCell;
    const cosY = cosRow[row]! * waveAmp;
    const rowOffset = row * cols;

    for (let col = 0; col < cols; col++) {
      const idx = rowOffset + col;
      const w = weight[idx]!;
      const wave = sinCol[col]! * cosY;
      const sparkle = hasSparkle
        ? (fastSparkleHash(col, row, phaseStep) - 0.35) * sparkleGain
        : 0;

      let val: number;
      if (hasGrid) {
        val = base[idx]! * bassBoost + jitter[idx]! + w * (wave + sparkle);
      } else {
        const raw = base[idx]! + jitter[idx]! + w * wave;
        val = (raw > 0 ? raw : 0) * bassBoost + w * sparkle;
      }
      if (val < 0.14) continue;

      const tier = glyphTierFor(val);
      if (tier === -1) continue;

      const alpha = dark
        ? Math.min(0.8, 0.12 + val * 0.56 + alphaBoost)
        : Math.min(0.62, 0.1 + val * 0.42 + alphaBoost * 0.8);
      let bucket = ((alpha - loAlpha) * invSpan) | 0;
      if (bucket < 0) bucket = 0;
      else if (bucket >= ALPHA_BUCKETS) bucket = ALPHA_BUCKETS - 1;

      const pos = scratch.len[bucket]!;
      scratch.cx[bucket]![pos] = col * cell + halfCell;
      scratch.cy[bucket]![pos] = cy;
      scratch.tier[bucket]![pos] = tier;
      scratch.len[bucket] = pos + 1;
    }
  }

  const strokeW = compact ? 1.05 : fullBleed ? 1.25 : 1.2;
  const scale =
    (compact ? 0.82 : fullBleed ? 1.08 : 1) * (1 + audio.kick * 0.16);
  const s0 = 1.5 * scale;
  const hs0 = s0 * 0.5;
  const d1 = 2.3 * scale;
  const d2 = 2.5 * scale;
  const rad3 = 3.0 * scale;
  const dot3 = 1.6 * scale;
  const hdot3 = dot3 * 0.5;
  const s4 = 6.0 * scale;
  const hs4 = s4 * 0.5;
  const s5 = 6.4 * scale;
  const hs5 = s5 * 0.5;
  const TAU = Math.PI * 2;

  ctx.lineWidth = strokeW;

  for (let b = 0; b < ALPHA_BUCKETS; b++) {
    const count = scratch.len[b]!;
    if (count === 0) continue;

    const color = palette[b]!;
    ctx.fillStyle = color;
    ctx.strokeStyle = color;

    const bCx = scratch.cx[b]!;
    const bCy = scratch.cy[b]!;
    const bTier = scratch.tier[b]!;

    let hasStroke = false;
    ctx.beginPath();

    for (let i = 0; i < count; i++) {
      const cx = bCx[i]!;
      const cy = bCy[i]!;
      const tier = bTier[i]!;

      if (tier === 0) {
        ctx.fillRect(cx - hs0, cy - hs0, s0, s0);
      } else if (tier === 1) {
        hasStroke = true;
        ctx.moveTo(cx - d1, cy + d1);
        ctx.lineTo(cx + d1, cy - d1);
      } else if (tier === 2) {
        hasStroke = true;
        ctx.moveTo(cx - d2, cy - d2);
        ctx.lineTo(cx + d2, cy + d2);
        ctx.moveTo(cx + d2, cy - d2);
        ctx.lineTo(cx - d2, cy + d2);
      } else if (tier === 3) {
        hasStroke = true;
        ctx.moveTo(cx + rad3, cy);
        ctx.arc(cx, cy, rad3, 0, TAU);
        ctx.fillRect(cx - hdot3, cy - hdot3, dot3, dot3);
      } else if (tier === 4) {
        hasStroke = true;
        ctx.rect(cx - hs4, cy - hs4, s4, s4);
      } else {
        ctx.fillRect(cx - hs5, cy - hs5, s5, s5);
      }
    }

    if (hasStroke) ctx.stroke();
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
  const sizeRef = useRef({ width: 0, height: 0 });
  const cacheRef = useRef<DitherGridCache | null>(null);
  const scratchRef = useRef<DrawScratch | null>(null);
  const styleRef = useRef<{
    dark: boolean;
    rgb: [number, number, number];
    palette: string[];
  }>({
    dark: true,
    rgb: [180, 180, 180],
    palette: buildAlphaPalette([180, 180, 180], true),
  });

  // Load and cache cover artwork luminance grid when imageUrl changes.
  useEffect(() => {
    if (ditherMode === "off") return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    scratchRef.current ??= createDrawScratch();

    let cancelled = false;
    const subtle = ditherMode === "subtle";

    const syncStyleAndDraw = () => {
      if (cancelled) return;
      const dark = document.documentElement.classList.contains("dark");
      const rgb = readArtRgb(canvas);
      styleRef.current = {
        dark,
        rgb,
        palette: buildAlphaPalette(rgb, dark),
      };
      drawGlyphMatrix(
        canvas,
        sizeRef.current,
        cacheRef,
        scratchRef.current!,
        gridRef.current,
        styleRef.current.palette,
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

    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) {
        sizeRef.current = {
          width: Math.round(entry.contentRect.width),
          height: Math.round(entry.contentRect.height),
        };
      } else {
        sizeRef.current = { width: 0, height: 0 };
      }
      syncStyleAndDraw();
    });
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
    scratchRef.current ??= createDrawScratch();

    const subtle = ditherMode === "subtle";
    const allowMotion = !reducedMotion && ambientMode !== "off";

    if (!allowMotion || !active || (!analyser && !sampleBands)) {
      drawGlyphMatrix(
        canvas,
        sizeRef.current,
        cacheRef,
        scratchRef.current,
        gridRef.current,
        styleRef.current.palette,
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
    const minFrameMs = isCoarsePointer() ? 40 : 33;
    let rafId = 0;
    let stopped = false;
    let lastTick = performance.now();
    let lastDraw = 0;

    const tick = (now: number) => {
      rafId = 0;
      if (stopped || document.hidden) return;
      const dt = Math.max(0, now - lastTick);
      lastTick = now;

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
          sizeRef.current,
          cacheRef,
          scratchRef.current!,
          gridRef.current,
          styleRef.current.palette,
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

    const schedule = () => {
      if (!stopped && !document.hidden && !rafId) {
        lastTick = performance.now();
        rafId = window.requestAnimationFrame(tick);
      }
    };
    const onVisibility = () => {
      if (document.hidden) {
        if (rafId) {
          window.cancelAnimationFrame(rafId);
          rafId = 0;
        }
      } else {
        schedule();
      }
    };

    document.addEventListener("visibilitychange", onVisibility);
    schedule();
    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", onVisibility);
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
