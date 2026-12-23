"use client";

import {
  writeAttribute,
  writeText,
} from "@/components/music-player/player-hooks";
import type { TimelineHover } from "@/components/track-audio/use-timeline-scrub";
import { formatSeconds } from "@workspace/ui/lib/format";
import { cn } from "@workspace/ui/lib/utils";
import type { RefObject } from "react";

type HoverPillAlign = "start" | "center" | "end";

function hoverPillAlign(ratio: number): HoverPillAlign {
  if (ratio < 0.15) return "start";
  if (ratio > 0.85) return "end";
  return "center";
}

type TimelineHoverRefs = {
  ghost: HTMLElement | null;
  pill: HTMLElement | null;
};

/**
 * Imperatively positions the timeline hover hairline + readout pill using
 * compositor transforms and direct text writes, avoiding React re-renders and
 * layout recalculation during pointer movement.
 */
export function applyTimelineHover(
  refs: TimelineHoverRefs,
  hover: TimelineHover | null,
  formatReadout?: (hover: TimelineHover) => string
) {
  const { ghost, pill } = refs;
  if (!hover) {
    if (ghost && ghost.style.opacity !== "0") {
      ghost.style.opacity = "0";
    }
    writeText(pill, "");
    return;
  }

  if (ghost) {
    const transform = `translateX(${(hover.ratio * 100).toFixed(4)}%)`;
    if (ghost.style.transform !== transform) {
      ghost.style.transform = transform;
    }
    if (ghost.style.opacity !== "1") {
      ghost.style.opacity = "1";
    }
  }

  if (pill) {
    writeAttribute(pill, "data-align", hoverPillAlign(hover.ratio));
    writeText(
      pill,
      formatReadout ? formatReadout(hover) : formatSeconds(hover.seconds)
    );
  }
}

/**
 * Mounted `fine:` hover hairline and timecode/metric readout pill driven via
 * DOM refs (`applyTimelineHover`).
 */
export function TimelineHoverGhost({
  ghostRef,
  pillRef,
  className,
}: {
  ghostRef: RefObject<HTMLDivElement | null>;
  pillRef: RefObject<HTMLSpanElement | null>;
  className?: string;
}) {
  return (
    <div
      aria-hidden
      className={cn(
        "pointer-events-none absolute inset-0 hidden overflow-x-clip fine:block",
        className
      )}
    >
      <div
        ref={ghostRef}
        data-slot="timeline-hover-ghost"
        className="absolute inset-0 opacity-0"
        style={{ transform: "translateX(0%)" }}
      >
        <span className="absolute inset-y-0 left-0 w-px bg-ink-faint/60" />
        <span
          ref={pillRef}
          data-slot="timeline-hover-pill"
          data-align="center"
          className="absolute top-1 left-0 z-10 rounded-sm border border-rule bg-paper/95 px-1.5 py-0.5 text-micro/none whitespace-nowrap text-ink tabular-nums shadow-menu data-[align=center]:-translate-x-1/2 data-[align=end]:-translate-x-full data-[align=start]:translate-x-0"
        />
      </div>
    </div>
  );
}
