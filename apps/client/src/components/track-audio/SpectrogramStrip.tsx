"use client";

import {
  buildSpectrogramLut,
  formatSpectrogramReadout,
  hzForTopFraction,
  renderSpectrogramToPixels,
  spectrogramByteToDb,
  srgbToOklch,
  topFractionForHz,
  type OklchColor,
} from "@/components/track-audio/spectrogram-lut";
import { StripRow } from "@/components/track-audio/StripRow";
import { mediaProxyUrl } from "@/lib/utils";
import { ArrowsMaximize, ArrowsMinimize } from "@backshelf/icons";
import { SPECTROGRAM_FLOOR_DB } from "@workspace/dsp/offline";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { cn } from "@workspace/ui/lib/utils";
import { useEffect, useRef, useState } from "react";

type DecodedSpectrogram = {
  width: number;
  height: number;
  data: Uint8Array;
};

const MAX_DECODED_SPECTROGRAMS = 32;

type CachedSpectrogramEntry = {
  promise: Promise<DecodedSpectrogram>;
  controller: AbortController;
  consumers: number;
  settled: boolean;
};

const decodedCache = new Map<string, CachedSpectrogramEntry>();

function evictOldestSpectrogramIfNeeded() {
  while (decodedCache.size > MAX_DECODED_SPECTROGRAMS) {
    let evicted = false;
    for (const [key, entry] of decodedCache) {
      if (entry.consumers === 0) {
        decodedCache.delete(key);
        evicted = true;
        break;
      }
    }
    if (!evicted) break;
  }
}

async function decodeSpectrogramPng(
  url: string,
  signal: AbortSignal
): Promise<DecodedSpectrogram> {
  let response: Response;
  try {
    response = await fetch(url, { signal });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new Error("Could not load spectrogram image", { cause: error });
  }
  if (!response.ok) {
    throw new Error("Could not load spectrogram image");
  }
  const blob = await response.blob();
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(bitmapSourceFrom(blob));
  } catch (error) {
    throw new Error("Could not decode spectrogram image", { cause: error });
  }
  try {
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Could not decode spectrogram image");
    ctx.drawImage(bitmap, 0, 0);
    const rgba = ctx.getImageData(0, 0, bitmap.width, bitmap.height).data;
    const data = new Uint8Array(bitmap.width * bitmap.height);
    for (let i = 0; i < data.length; i++) {
      data[i] = rgba[i * 4]!;
    }
    return { width: bitmap.width, height: bitmap.height, data };
  } finally {
    bitmap.close();
  }
}

function bitmapSourceFrom(blob: Blob): ImageBitmapSource {
  return blob;
}

function acquireDecodedSpectrogram(url: string): {
  promise: Promise<DecodedSpectrogram>;
  release: () => void;
} {
  let entry = decodedCache.get(url);
  if (entry) {
    // Refresh LRU recency.
    decodedCache.delete(url);
    decodedCache.set(url, entry);
  } else {
    const controller = new AbortController();
    const next: CachedSpectrogramEntry = {
      promise: Promise.resolve({
        width: 0,
        height: 0,
        data: new Uint8Array(0),
      }),
      controller,
      consumers: 0,
      settled: false,
    };
    next.promise = decodeSpectrogramPng(url, controller.signal)
      .then((decoded) => {
        next.settled = true;
        return decoded;
      })
      .catch((error) => {
        if (decodedCache.get(url) === next) decodedCache.delete(url);
        throw error;
      });
    decodedCache.set(url, next);
    evictOldestSpectrogramIfNeeded();
    entry = next;
  }
  entry.consumers += 1;
  const activeEntry = entry;
  let released = false;
  return {
    promise: activeEntry.promise,
    release: () => {
      if (released) return;
      released = true;
      activeEntry.consumers = Math.max(0, activeEntry.consumers - 1);
      if (activeEntry.consumers === 0 && !activeEntry.settled) {
        activeEntry.controller.abort();
        if (decodedCache.get(url) === activeEntry) decodedCache.delete(url);
      }
      evictOldestSpectrogramIfNeeded();
    },
  };
}

let swatchCtx: CanvasRenderingContext2D | null = null;

function cssColorToOklch(cssColor: string): OklchColor | null {
  if (!cssColor) return null;
  if (!swatchCtx && typeof document !== "undefined") {
    const c = document.createElement("canvas");
    c.width = 1;
    c.height = 1;
    swatchCtx = c.getContext("2d", { willReadFrequently: true });
  }
  if (!swatchCtx) return null;
  swatchCtx.clearRect(0, 0, 1, 1);
  swatchCtx.fillStyle = "transparent";
  swatchCtx.fillStyle = cssColor;
  swatchCtx.fillRect(0, 0, 1, 1);
  const pixel = swatchCtx.getImageData(0, 0, 1, 1).data;
  return srgbToOklch(pixel[0]!, pixel[1]!, pixel[2]!);
}

function readRoomPalette(element: HTMLElement): {
  dark: boolean;
  artLch: OklchColor;
} {
  const styles = getComputedStyle(element);
  const paperColor = styles.getPropertyValue("--paper").trim();
  const artColor = styles.getPropertyValue("--art").trim();
  const paperLch = cssColorToOklch(paperColor);
  const dark = paperLch
    ? paperLch.L < 0.5
    : document.documentElement.classList.contains("dark");
  const artLch = cssColorToOklch(artColor) ?? { L: 0.55, C: 0, H: 0 };
  return { dark, artLch };
}

const FREQUENCY_GUIDES = [100, 1000, 10_000] as const;
const FREQUENCY_TICKS: readonly { hz: number; label: string }[] = [
  { hz: 50, label: "50" },
  { hz: 200, label: "200" },
  { hz: 1000, label: "1k" },
  { hz: 4000, label: "4k" },
  { hz: 16_000, label: "16k" },
];

/**
 * Studio-grade listening-room spectrogram: decodes the calibrated grayscale
 * PNG once into a cached `Uint8Array`, paints to a DPR-scaled `<canvas>` via a
 * 256-entry OKLCH `--art` LUT (`[−68 dB, −6 dB]`, gamma `1.35`, silence
 * transparent), overlays subtle log-frequency guides and ticks, and shows a
 * `fine:` hover crosshair with `time · Hz (note) · dB` studio readout.
 */
export function SpectrogramStrip({
  spectrogramKey,
  durationSeconds,
  getSeconds,
  onSeek,
  expanded: controlledExpanded,
  onExpandedChange,
  hideHeader = false,
}: {
  spectrogramKey: string;
  durationSeconds: number;
  getSeconds: () => number;
  onSeek: (seconds: number) => void;
  /** Controlled height state when the parent bay header owns the Expand toggle. */
  expanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
  /** Omit the row's own label/expand header when the bay header carries it. */
  hideHeader?: boolean;
}) {
  const [uncontrolledExpanded, setUncontrolledExpanded] = useState(false);
  const expanded = controlledExpanded ?? uncontrolledExpanded;
  const toggleExpanded = () => {
    const next = !expanded;
    if (onExpandedChange) onExpandedChange(next);
    else setUncontrolledExpanded(next);
  };
  const url = mediaProxyUrl(spectrogramKey);
  type LoadState =
    | { url: string | null; status: "loading"; decoded: null; error: null }
    | {
        url: string | null;
        status: "ready";
        decoded: DecodedSpectrogram;
        error: null;
      }
    | { url: string | null; status: "error"; decoded: null; error: string };

  const [loadState, setLoadState] = useState<LoadState>(() =>
    url
      ? { url, status: "loading", decoded: null, error: null }
      : {
          url: null,
          status: "error",
          decoded: null,
          error: "Could not load spectrogram image",
        }
  );
  const [attempt, setAttempt] = useState(0);

  if (loadState.url !== url) {
    setLoadState(
      url
        ? { url, status: "loading", decoded: null, error: null }
        : {
            url: null,
            status: "error",
            decoded: null,
            error: "Could not load spectrogram image",
          }
    );
  }

  const activeState: LoadState =
    loadState.url === url
      ? loadState
      : url
        ? { url, status: "loading", decoded: null, error: null }
        : {
            url: null,
            status: "error",
            decoded: null,
            error: "Could not load spectrogram image",
          };
  const decoded = activeState.status === "ready" ? activeState.decoded : null;
  const isReady = activeState.status === "ready";

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const crosshairRef = useRef<HTMLElement>(null);
  const [boxSize, setBoxSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });
  const [paletteTick, setPaletteTick] = useState(0);

  useEffect(() => {
    if (!url || typeof createImageBitmap !== "function") return;
    let cancelled = false;
    const { promise, release } = acquireDecodedSpectrogram(url);
    promise
      .then((result) => {
        if (!cancelled) {
          setLoadState({ url, status: "ready", decoded: result, error: null });
        }
      })
      .catch((error) => {
        if (cancelled) return;
        const message =
          error instanceof Error && error.message
            ? error.message
            : "Could not decode spectrogram image";
        setLoadState({ url, status: "error", decoded: null, error: message });
      });
    return () => {
      cancelled = true;
      release();
    };
  }, [url, attempt]);

  const handleRetry = () => {
    if (!url) return;
    setLoadState({ url, status: "loading", decoded: null, error: null });
    setAttempt((n) => n + 1);
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const { width, height } = entry.contentRect;
      setBoxSize((prev) =>
        prev.width === width && prev.height === height
          ? prev
          : { width, height }
      );
    });
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const bump = () => setPaletteTick((t) => t + 1);
    const observer = new MutationObserver(bump);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "style", "data-theme"],
    });
    const artHost = canvas.closest<HTMLElement>("[style*='--art']");
    if (artHost && artHost !== document.documentElement) {
      observer.observe(artHost, {
        attributes: true,
        attributeFilter: ["style"],
      });
    }
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !decoded || boxSize.width <= 0 || boxSize.height <= 0) {
      return;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const dstWidth = Math.max(1, Math.round(boxSize.width * dpr));
    const dstHeight = Math.max(1, Math.round(boxSize.height * dpr));
    if (canvas.width !== dstWidth) canvas.width = dstWidth;
    if (canvas.height !== dstHeight) canvas.height = dstHeight;

    const palette = readRoomPalette(canvas);
    const lut = buildSpectrogramLut(palette);
    const imageData = ctx.createImageData(dstWidth, dstHeight);
    const out = new Uint32Array(imageData.data.buffer);

    renderSpectrogramToPixels({
      data: decoded.data,
      srcWidth: decoded.width,
      srcHeight: decoded.height,
      dstWidth,
      dstHeight,
      lut,
      out,
    });
    ctx.putImageData(imageData, 0, 0);
  }, [decoded, boxSize, paletteTick]);

  const sampleDbAt = (ratio: number, yRatio: number): number => {
    if (!decoded) return SPECTROGRAM_FLOOR_DB;
    const col = Math.min(
      decoded.width - 1,
      Math.max(0, Math.floor(ratio * decoded.width))
    );
    const band = Math.min(
      decoded.height - 1,
      Math.max(0, Math.round((1 - yRatio) * (decoded.height - 1)))
    );
    const byte = decoded.data[band * decoded.width + col] ?? 0;
    return spectrogramByteToDb(byte);
  };

  return (
    <StripRow
      label="Spectrogram"
      durationSeconds={durationSeconds}
      getSeconds={getSeconds}
      onSeek={onSeek}
      hideHeader={hideHeader}
      hoverEnabled={isReady}
      className={
        expanded
          ? "h-52 overflow-hidden rounded-xs border border-rule/60 bg-[color-mix(in_oklab,var(--paper)_42%,transparent)] coarse:h-52"
          : "h-28 overflow-hidden rounded-xs border border-rule/60 bg-[color-mix(in_oklab,var(--paper)_42%,transparent)] phone:h-22 coarse:h-22"
      }
      eyebrow={
        <button
          type="button"
          aria-pressed={expanded}
          onClick={toggleExpanded}
          className="inline-flex cursor-pointer items-center gap-1 font-mono text-micro text-ink-soft motion-ink hover:text-ink"
        >
          {expanded ? (
            <>
              <ArrowsMinimize className="size-3" aria-hidden />
              Collapse
            </>
          ) : (
            <>
              <ArrowsMaximize className="size-3" aria-hidden />
              Expand
            </>
          )}
        </button>
      }
      formatHoverReadout={
        isReady
          ? (hover) => {
              const hz = hzForTopFraction(hover.yRatio);
              const db = sampleDbAt(hover.ratio, hover.yRatio);
              return formatSpectrogramReadout(hover.seconds, hz, db);
            }
          : undefined
      }
      onHoverFrame={
        isReady
          ? (hover) => {
              const crosshair = crosshairRef.current;
              if (!crosshair) return;
              if (!hover) {
                if (crosshair.style.opacity !== "0") {
                  crosshair.style.opacity = "0";
                }
                return;
              }
              const transform = `translateY(${(hover.yRatio * 100).toFixed(4)}%)`;
              if (crosshair.style.transform !== transform) {
                crosshair.style.transform = transform;
              }
              if (crosshair.style.opacity !== "1") {
                crosshair.style.opacity = "1";
              }
            }
          : undefined
      }
    >
      <canvas
        ref={canvasRef}
        aria-hidden
        className={cn(
          "pointer-events-none absolute inset-0 size-full",
          !isReady && "invisible"
        )}
      />
      {activeState.status === "loading" && (
        <div
          role="status"
          aria-live="polite"
          aria-busy="true"
          className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center"
        >
          <Skeleton className="absolute inset-0 size-full rounded-none" />
          <span className="relative z-10 font-mono text-micro text-ink-soft">
            Loading spectrogram…
          </span>
        </div>
      )}
      {activeState.status === "error" && (
        <div
          role="status"
          aria-live="polite"
          className="absolute inset-0 z-10 flex items-center justify-center gap-3 px-3"
        >
          <span className="font-mono text-micro text-danger">
            {activeState.error}
          </span>
          <button
            type="button"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              handleRetry();
            }}
            className="cursor-pointer rounded-sm border border-rule bg-paper-sunk px-2.5 py-1 font-mono text-micro text-ink-soft motion-ink hover:border-ink-faint hover:text-ink"
          >
            Retry
          </button>
        </div>
      )}
      {isReady && (
        <>
          {FREQUENCY_GUIDES.map((hz) => (
            <span
              key={hz}
              aria-hidden
              className="pointer-events-none absolute inset-x-0 h-px bg-[color-mix(in_oklab,var(--ink)_8%,transparent)]"
              style={{ top: `${topFractionForHz(hz) * 100}%` }}
            />
          ))}
          <div
            aria-hidden
            className="pointer-events-none absolute inset-y-0 right-1 select-none"
          >
            {FREQUENCY_TICKS.map(({ hz, label }) => {
              const pct = Math.min(92, Math.max(8, topFractionForHz(hz) * 100));
              return (
                <span
                  key={hz}
                  className="absolute right-0 -translate-y-1/2 text-micro/none text-ink-faint tabular-nums"
                  style={{ top: `${pct}%` }}
                >
                  {label}
                </span>
              );
            })}
          </div>
          <i
            ref={crosshairRef}
            data-slot="spectrogram-crosshair"
            aria-hidden
            className="pointer-events-none absolute inset-0 hidden opacity-0 fine:block"
            style={{ transform: "translateY(0%)" }}
          >
            <span className="absolute inset-x-0 top-0 h-px bg-ink-faint/60" />
          </i>
        </>
      )}
    </StripRow>
  );
}
