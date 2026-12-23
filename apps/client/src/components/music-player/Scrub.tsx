"use client";

import {
  useDuration,
  useMusicPlayerStore,
  usePlayerActions,
  useProgressFrames,
  writeAttribute,
  writeText,
} from "@/components/music-player/player-hooks";
import {
  clampPosition,
  keyboardSeek,
  progressReadout,
} from "@/components/music-player/scrub-math";
import type { PlayerSize } from "@/components/music-player/types";
import { seekStep } from "@/lib/policies/playback";
import { usePlaybackPolicy } from "@/lib/policies/provider";
import { useFormat } from "@workspace/ui/components/format-provider";
import {
  clusterMarks,
  type CommentMark,
} from "@workspace/ui/components/waveform";
import { cn } from "@workspace/ui/lib/utils";
import {
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";

/** The mini-player wears the position as a hairline it cannot be seeked by. */
export type ScrubSize = PlayerSize | "hairline";

const FOCUS_RING =
  "focus-visible:ring-2 focus-visible:ring-art/40 focus-visible:outline-hidden";

const TRACK_BASE = cn(
  "block w-full overflow-hidden rounded-xs motion-ink",
  "bg-[color-mix(in_oklab,var(--ink)_20%,transparent)]"
);

/**
 * The played part. Scaled rather than sized so the per-frame position update
 * stays on the compositor instead of laying the surface out again.
 *
 * The frames that carry a jump rather than a tick of playback are marked
 * `data-seeking` on the slider, and only then does the scale transition: sixty
 * eased frames a second would smear the playhead, while an unannounced cut
 * across the bar reads as a glitch.
 */
const FILL = cn(
  "block h-full w-full origin-left scale-x-(--v) bg-art motion-ink",
  "group-data-seeking/scrub:transition-[scale]",
  "group-data-seeking/scrub:duration-(--dur-quick) group-data-seeking/scrub:ease-arrive"
);

const TIME_LEAD =
  "shrink-0 font-mono text-micro/none text-ink-soft tabular-nums select-none";
const TIME_TRAIL =
  "shrink-0 font-mono text-micro/none text-ink-faint tabular-nums select-none";

/** How long the fill glides over a jump; matches `--dur-quick`. */
const GLIDE_MS = 140;

type SeekGlide = { start: () => void; cancel: () => void };

/**
 * Holds its own position for the length of a pointer drag so incoming rAF
 * progress frames do not snap the fill back under the finger, seeking once on
 * release.
 */
function useScrubDrag(
  duration: number,
  getProgress: () => number,
  seek: (seconds: number) => void,
  glide: SeekGlide
) {
  const [dragPos, setDragPos] = useState<number | null>(null);
  const playback = usePlaybackPolicy();

  const positionFor = (event: PointerEvent<HTMLElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return clampPosition((event.clientX - rect.left) / rect.width, duration);
  };

  const release = (event: PointerEvent<HTMLElement>) => {
    if (dragPos === null) return;
    seek(positionFor(event));
    setDragPos(null);
  };

  const cancelDrag = () => {
    if (dragPos === null) return;
    glide.cancel();
    setDragPos(null);
  };

  return {
    dragPos,
    handlers: {
      onPointerDown: (event: PointerEvent<HTMLElement>) => {
        if (!duration) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        glide.start();
        setDragPos(positionFor(event));
      },
      onPointerMove: (event: PointerEvent<HTMLElement>) => {
        if (dragPos === null) return;
        glide.cancel();
        setDragPos(positionFor(event));
      },
      onPointerUp: release,
      onPointerCancel: cancelDrag,
      onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
        const target = keyboardSeek(
          event.key,
          dragPos ?? getProgress(),
          duration,
          seekStep(playback, event.shiftKey)
        );
        if (target === null) return;
        event.preventDefault();
        glide.start();
        seek(target);
      },
    },
  };
}

/**
 * Studio timeline scrubber across compact, docked, and full-screen player
 * surfaces.
 *
 * On `card`, tabular timecodes flank the squared-off 2px rail inline so time
 * is always legible and zero dead space sits under the bar. On `full`, the
 * rail carries timecoded comment ticks and a tactile studio fader cap with
 * elapsed and remaining readouts aligned directly beneath.
 */
export function Scrub({
  size,
  showTimes = true,
  marks,
  active = true,
  className,
}: {
  size: ScrubSize;
  /** Whether to render the elapsed / remaining timecodes. */
  showTimes?: boolean;
  /** Full only: timecoded comments drawn as subtle tick indicators on the bar. */
  marks?: readonly CommentMark[];
  /** Allows occluded decks (e.g. sidebar player under full-screen NowPlaying) to pause DOM updates. */
  active?: boolean;
  className?: string;
}) {
  const duration = useDuration();
  const { getProgress } = useMusicPlayerStore();
  const { seek } = usePlayerActions();

  const rootRef = useRef<HTMLDivElement>(null);
  const sliderRef = useRef<HTMLDivElement>(null);
  const leadRef = useRef<HTMLSpanElement>(null);
  const trailRef = useRef<HTMLSpanElement>(null);
  const { playerTime } = useFormat();

  const glideUntilRef = useRef(0);
  const glide: SeekGlide = {
    start: () => {
      glideUntilRef.current = performance.now() + GLIDE_MS;
    },
    cancel: () => {
      glideUntilRef.current = 0;
    },
  };

  const { dragPos, handlers } = useScrubDrag(
    duration,
    getProgress,
    seek,
    glide
  );

  useProgressFrames((seconds) => {
    const readout = progressReadout(dragPos ?? seconds, duration, playerTime);
    rootRef.current?.style.setProperty("--v", String(readout.fraction));
    sliderRef.current?.toggleAttribute(
      "data-seeking",
      performance.now() < glideUntilRef.current
    );
    writeAttribute(
      sliderRef.current,
      "aria-valuenow",
      String(Math.round(readout.position))
    );
    writeAttribute(sliderRef.current, "aria-valuetext", readout.valueText);
    writeText(leadRef.current, readout.lead);
    writeText(trailRef.current, readout.trail);
  }, active);

  const markClusters = useMemo(
    () =>
      size === "full" && marks && marks.length > 0 && duration > 0
        ? clusterMarks(marks, duration)
        : [],
    [size, marks, duration]
  );

  if (size === "hairline") {
    return (
      <div ref={rootRef} className={"block"} aria-hidden>
        <span className={"block w-full"}>
          <span className={cn(TRACK_BASE, "h-0.5 rounded-none")}>
            <i className={FILL} />
          </span>
        </span>
      </div>
    );
  }

  const isCard = size === "card";
  const inlineRow = isCard && showTimes;
  const dragging = dragPos !== null;
  const initialSeconds =
    active && duration > 0 ? (dragPos ?? getProgress()) : 0;
  const initialReadout = progressReadout(initialSeconds, duration, playerTime);

  const slider = (
    <div
      ref={sliderRef}
      className={cn(
        "group/scrub relative flex cursor-pointer touch-none items-center rounded-xs",
        inlineRow
          ? "h-5 min-w-0 flex-1 coarse:h-11"
          : isCard
            ? "h-5 w-full coarse:h-11"
            : "h-7 w-full coarse:h-11",
        FOCUS_RING
      )}
      role={"slider"}
      tabIndex={0}
      aria-label={"Seek"}
      aria-valuemin={0}
      aria-valuemax={Math.max(0, Math.round(duration))}
      aria-valuenow={Math.round(initialReadout.position)}
      aria-valuetext={initialReadout.valueText}
      {...handlers}
    >
      <span
        className={cn(
          TRACK_BASE,
          isCard
            ? "h-0.5 group-hover/scrub:h-1 group-focus-visible/scrub:h-1"
            : "h-1 group-hover/scrub:h-1.5 group-focus-visible/scrub:h-1.5",
          dragging && (isCard ? "h-1" : "h-1.5")
        )}
        aria-hidden
      >
        <i className={FILL} />
      </span>

      {markClusters.length > 0 && (
        <span
          className={
            "pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2"
          }
          aria-hidden
        >
          {markClusters.map((cluster) => {
            const left = `${Math.min(100, Math.max(0, (cluster.positionMs / 1000 / duration) * 100))}%`;
            return (
              <span
                key={cluster.ids.join(",")}
                data-slot={"scrub-mark"}
                data-resolved={cluster.resolved ? "" : undefined}
                style={{ left }}
                className={cn(
                  "absolute top-1/2 h-3 w-0.5 -translate-x-1/2 -translate-y-1/2 rounded-xs ring-1 ring-paper/80",
                  cluster.resolved ? "bg-ink-faint" : "bg-art"
                )}
              />
            );
          })}
        </span>
      )}

      {/* Tactile studio playhead: a crisp vertical needle at rest on compact
          surfaces that steps up to a bordered studio fader cap on hover,
          focus, drag, and in the full-screen listening room. */}
      <span
        className={
          "pointer-events-none absolute inset-x-0 top-1/2 translate-x-[calc(var(--v)*100%)] -translate-y-1/2"
        }
        aria-hidden
      >
        <span
          className={cn(
            "block rounded-xs motion-ink",
            isCard
              ? cn(
                  "-ml-px h-2 w-0.5 bg-art",
                  "group-hover/scrub:-ml-[3px] group-hover/scrub:h-3 group-hover/scrub:w-1.5 group-hover/scrub:border group-hover/scrub:border-art group-hover/scrub:bg-paper group-hover/scrub:shadow-float",
                  "group-focus-visible/scrub:-ml-[3px] group-focus-visible/scrub:h-3 group-focus-visible/scrub:w-1.5 group-focus-visible/scrub:border group-focus-visible/scrub:border-art group-focus-visible/scrub:bg-paper group-focus-visible/scrub:shadow-float",
                  dragging &&
                    "-ml-[3px] h-3 w-1.5 border border-art bg-paper shadow-float"
                )
              : cn(
                  "-ml-[3px] h-3.5 w-1.5 border border-art bg-paper shadow-float",
                  dragging && "h-4"
                )
          )}
        />
      </span>
    </div>
  );

  if (isCard) {
    return (
      <div
        ref={rootRef}
        className={cn(
          showTimes ? "flex items-center gap-2" : "block",
          className
        )}
      >
        {showTimes && (
          <span ref={leadRef} className={cn(TIME_LEAD, "min-w-[4ch]")} />
        )}
        {slider}
        {showTimes && (
          <span
            ref={trailRef}
            className={cn(TIME_TRAIL, "min-w-[4.5ch] text-right")}
          />
        )}
      </div>
    );
  }

  return (
    <div
      ref={rootRef}
      className={cn("relative flex flex-col gap-0.5", className)}
    >
      {slider}
      {showTimes && (
        <span className={"flex items-center justify-between"}>
          <span ref={leadRef} className={TIME_LEAD} />
          <span ref={trailRef} className={TIME_TRAIL} />
        </span>
      )}
    </div>
  );
}
