"use client";

import {
  useProgressFrames,
  writeAttribute,
} from "@/components/music-player/player-hooks";
import { keyboardSeek } from "@/components/music-player/scrub-math";
import {
  applyTimelineHover,
  TimelineHoverGhost,
} from "@/components/track-audio/TimelineHoverGhost";
import {
  useTimelineScrub,
  type TimelineHover,
} from "@/components/track-audio/use-timeline-scrub";
import { seekStep } from "@/lib/policies/playback";
import { usePlaybackPolicy } from "@/lib/policies/provider";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { formatSeconds } from "@workspace/ui/lib/format";
import { LABEL } from "@workspace/ui/lib/shell";
import { cn } from "@workspace/ui/lib/utils";
import {
  createContext,
  use,
  useEffect,
  useRef,
  type KeyboardEvent,
  type ReactNode,
} from "react";

export type PlayheadTarget = {
  playhead: HTMLElement;
  slider: HTMLElement | null;
};

type PlayheadRegistry = (target: PlayheadTarget) => () => void;

export const PlayheadRegistryContext = createContext<PlayheadRegistry | null>(
  null
);

export function stripTimeValueText(
  seconds: number,
  durationSeconds: number
): string {
  const known = durationSeconds > 0;
  const clamped = known ? Math.min(durationSeconds, Math.max(0, seconds)) : 0;
  const elapsed = formatSeconds(clamped);
  return known ? `${elapsed} of ${formatSeconds(durationSeconds)}` : elapsed;
}

function StandalonePlayhead({
  playheadRef,
  sliderRef,
  durationSeconds,
  live,
}: {
  playheadRef: React.RefObject<HTMLElement | null>;
  sliderRef: React.RefObject<HTMLDivElement | null>;
  durationSeconds: number;
  live: boolean;
}) {
  useProgressFrames((seconds) => {
    const playhead = playheadRef.current;
    const currentSeconds =
      live && durationSeconds > 0
        ? Math.min(durationSeconds, Math.max(0, seconds))
        : 0;
    if (playhead) {
      const fraction =
        live && durationSeconds > 0 ? currentSeconds / durationSeconds : 0;
      const transform = `translateX(${(fraction * 100).toFixed(4)}%)`;
      if (playhead.style.transform !== transform) {
        playhead.style.transform = transform;
      }
      const opacity = live ? "1" : "0";
      if (playhead.style.opacity !== opacity) {
        playhead.style.opacity = opacity;
      }
    }
    writeAttribute(
      sliderRef.current,
      "aria-valuenow",
      String(Math.round(currentSeconds))
    );
    writeAttribute(
      sliderRef.current,
      "aria-valuetext",
      stripTimeValueText(currentSeconds, durationSeconds)
    );
  });
  return null;
}

/**
 * One captioned strip row under the waveform: a 16px eyebrow row above the
 * strip canvas (`label` on the left, optional metadata/controls on the right),
 * then a `px-2`-aligned interactive seek surface matching `.wave`'s padding.
 */
export function StripRow({
  label,
  durationSeconds,
  getSeconds,
  onSeek,
  eyebrow,
  footer,
  hideHeader = false,
  hoverEnabled = true,
  formatHoverReadout,
  onHoverFrame,
  live = false,
  className,
  children,
}: {
  label: string;
  durationSeconds: number;
  /** The position a keyboard step starts from; read at the moment of the
   *  key press rather than a reactive prop, so a strip never re-renders on
   *  every playback frame. */
  getSeconds: () => number;
  onSeek: (seconds: number) => void;
  eyebrow?: ReactNode;
  footer?: ReactNode;
  /** Omit the row's label bar when a single-strip bay header already names it. */
  hideHeader?: boolean;
  /** Disable hover ghost/readout updates while the strip's data is not ready. */
  hoverEnabled?: boolean;
  formatHoverReadout?: (hover: TimelineHover) => string;
  onHoverFrame?: (hover: TimelineHover | null) => void;
  /** Used when rendered standalone outside `MeasureStack` (e.g. `CompareChangeStrip`). */
  live?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const playback = usePlaybackPolicy();
  const registerPlayhead = use(PlayheadRegistryContext);
  const inBay = registerPlayhead !== null;
  const sliderRef = useRef<HTMLDivElement>(null);
  const playheadRef = useRef<HTMLElement>(null);
  const hoverGhostRef = useRef<HTMLDivElement>(null);
  const hoverPillRef = useRef<HTMLSpanElement>(null);

  const { dragPos, surfaceProps } = useTimelineScrub({
    durationSeconds,
    onSeek,
    surfaceRef: sliderRef,
    onHoverFrame: (hover) => {
      const activeHover = hoverEnabled ? hover : null;
      applyTimelineHover(
        { ghost: hoverGhostRef.current, pill: hoverPillRef.current },
        activeHover,
        formatHoverReadout
      );
      onHoverFrame?.(activeHover);
    },
  });

  useEffect(() => {
    if (!registerPlayhead || !playheadRef.current) return;
    return registerPlayhead({
      playhead: playheadRef.current,
      slider: sliderRef.current,
    });
  }, [registerPlayhead]);

  const seekFromKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = keyboardSeek(
      event.key,
      getSeconds(),
      durationSeconds,
      seekStep(playback, event.shiftKey)
    );
    if (target === null) return;
    event.preventDefault();
    onSeek(target);
  };

  const padX = inBay ? "px-3" : "px-2";
  const initialSeconds =
    durationSeconds > 0
      ? Math.min(durationSeconds, Math.max(0, getSeconds()))
      : 0;

  return (
    <div
      className={cn(
        "border-t border-rule first:border-t-0",
        inBay ? "py-2.5" : "py-1.5"
      )}
    >
      {!hideHeader && (
        <div
          className={cn(
            "mb-1.5 flex h-4 items-center justify-between gap-2",
            padX
          )}
        >
          <span className={cn(LABEL, "min-w-0 truncate text-ink-soft")}>
            {label}
          </span>
          {eyebrow}
        </div>
      )}
      <div className={padX}>
        <div className="relative">
          <div
            ref={sliderRef}
            role="slider"
            tabIndex={0}
            aria-label={`Seek to a position in ${label.toLowerCase()}`}
            aria-valuemin={0}
            aria-valuemax={Math.max(0, Math.round(durationSeconds))}
            aria-valuenow={Math.round(initialSeconds)}
            aria-valuetext={stripTimeValueText(initialSeconds, durationSeconds)}
            className={cn(
              "relative h-6 min-w-0 cursor-pointer touch-pan-y select-none coarse:h-11",
              className
            )}
            {...surfaceProps}
            onKeyDown={seekFromKey}
          >
            {children}
            <i
              ref={playheadRef}
              aria-hidden
              className="pointer-events-none absolute inset-0 opacity-0 motion-reveal"
              style={{ transform: "translateX(0%)" }}
            >
              <span className="absolute inset-y-0 left-0 w-px bg-ink" />
            </i>
            {!registerPlayhead && (
              <StandalonePlayhead
                playheadRef={playheadRef}
                sliderRef={sliderRef}
                durationSeconds={durationSeconds}
                live={live}
              />
            )}
          </div>
          {hoverEnabled && (
            <TimelineHoverGhost
              ghostRef={hoverGhostRef}
              pillRef={hoverPillRef}
              dragPos={dragPos}
              formatReadout={formatHoverReadout}
            />
          )}
        </div>
      </div>
      {footer && <div className={cn("mt-1.5", padX)}>{footer}</div>}
    </div>
  );
}

/**
 * Reserved-height fallback row for a toggled analysis strip while its data is
 * loading, unavailable, or failed. Keeps the strip header visible and matches
 * the rendered strip's height so arriving data causes zero layout shift.
 */
export function StripStatusRow({
  label,
  status,
  heightClassName,
  loadingMessage,
  unavailableMessage,
  errorMessage,
  onRetry,
  hideHeader = false,
}: {
  label: string;
  status: "loading" | "unavailable" | "error";
  heightClassName: string;
  loadingMessage: string;
  unavailableMessage?: string;
  errorMessage?: string | null;
  onRetry?: () => void;
  hideHeader?: boolean;
}) {
  return (
    <div
      data-slot="strip-status-row"
      data-status={status}
      className="border-t border-rule py-2.5 first:border-t-0"
    >
      {!hideHeader && (
        <div className="mb-1.5 flex h-4 items-center justify-between gap-2 px-3">
          <span className={cn(LABEL, "min-w-0 truncate text-ink-soft")}>
            {label}
          </span>
        </div>
      )}
      <div className="px-3">
        <div
          role="status"
          aria-live="polite"
          aria-busy={status === "loading" ? true : undefined}
          className={cn(
            "relative flex items-center justify-center overflow-hidden rounded-xs border border-rule/60 bg-[color-mix(in_oklab,var(--paper)_42%,transparent)]",
            heightClassName
          )}
        >
          {status === "loading" && (
            <>
              <Skeleton className="absolute inset-0 size-full rounded-none" />
              <span className="relative z-10 font-mono text-micro text-ink-soft">
                {loadingMessage}
              </span>
            </>
          )}
          {status === "unavailable" && (
            <span className="px-3 font-mono text-micro text-ink-faint">
              {unavailableMessage ?? "Not available for this version"}
            </span>
          )}
          {status === "error" && (
            <div className="flex items-center gap-3 px-3">
              <span className="font-mono text-micro text-danger">
                {errorMessage ?? "Could not load strip"}
              </span>
              {onRetry && (
                <button
                  type="button"
                  onClick={onRetry}
                  className="cursor-pointer rounded-sm border border-rule bg-paper-sunk px-2.5 py-1 font-mono text-micro text-ink-soft motion-ink hover:border-ink-faint hover:text-ink"
                >
                  Retry
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
