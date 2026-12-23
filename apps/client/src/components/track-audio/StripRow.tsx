"use client";

import {
  useProgressFrames,
  writeAttribute,
} from "@/components/music-player/player-hooks";
import { keyboardSeek } from "@/components/music-player/scrub-math";
import {
  useTimelineScrub,
  type TimelineHover,
} from "@/components/track-audio/use-timeline-scrub";
import { seekStep } from "@/lib/policies/playback";
import { usePlaybackPolicy } from "@/lib/policies/provider";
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

function hoverPillAlignClass(ratio: number): string {
  if (ratio < 0.15) return "translate-x-0";
  if (ratio > 0.85) return "-translate-x-full";
  return "-translate-x-1/2";
}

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
  renderHoverReadout,
  renderOverlay,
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
  renderHoverReadout?: (hover: TimelineHover) => ReactNode;
  renderOverlay?: (
    hover: TimelineHover | null,
    dragging?: boolean
  ) => ReactNode;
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

  const { hover, dragPos, surfaceProps } = useTimelineScrub({
    durationSeconds,
    onSeek,
  });
  const preview = dragPos ?? hover;
  const dragging = dragPos !== null;
  const isTouchDrag = dragPos?.pointerType === "touch";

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
            {renderOverlay?.(preview, dragging)}
            {preview && (
              <span
                aria-hidden
                className={cn(
                  "pointer-events-none absolute inset-y-0 w-px",
                  dragging ? "bg-ink/80" : "bg-ink-faint/60",
                  !dragging && "hidden fine:block"
                )}
                style={{ left: `${preview.ratio * 100}%` }}
              />
            )}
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
          {preview && (
            <span
              aria-hidden
              className={cn(
                "pointer-events-none absolute z-10 rounded-sm border border-rule bg-paper/95 px-1.5 py-0.5 font-mono text-micro/none whitespace-nowrap text-ink tabular-nums shadow-menu",
                isTouchDrag ? "bottom-full mb-1.5" : "top-1",
                !dragging && "hidden fine:block",
                hoverPillAlignClass(preview.ratio)
              )}
              style={{ left: `${preview.ratio * 100}%` }}
            >
              {renderHoverReadout
                ? renderHoverReadout(preview)
                : formatSeconds(preview.seconds)}
            </span>
          )}
        </div>
      </div>
      {footer && <div className={cn("mt-1.5", padX)}>{footer}</div>}
    </div>
  );
}
