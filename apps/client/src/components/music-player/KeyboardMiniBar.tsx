"use client";

import { PlayGlyph } from "@/components/music-player/PlayGlyph";
import {
  useDuration,
  useIsPlaying,
  usePlayerActions,
  useProgressFrames,
  writeText,
} from "@/components/music-player/player-hooks";
import { progressReadout } from "@/components/music-player/scrub-math";
import { Clock } from "@backshelf/icons";
import { IconButton } from "@workspace/ui/components/icon-button";
import { formatTimecode } from "@workspace/ui/lib/format";
import { cn } from "@workspace/ui/lib/utils";
import { useRef, type SyntheticEvent } from "react";

/**
 * Keeps the active comment textarea focused when a mini-bar control is tapped
 * so the soft keyboard stays open across play/pause and timestamp stamps.
 */
const preserveFocus = (event: SyntheticEvent) => {
  event.preventDefault();
};

/**
 * Compact 44px playback bar pinned at the bottom of `NowPlaying` above the
 * soft keyboard while writing comments on a phone.
 */
export function KeyboardMiniBar({
  bare,
  onStamp,
}: {
  bare: boolean;
  onStamp: () => void;
}) {
  const isPlaying = useIsPlaying();
  const duration = useDuration();
  const { togglePlay } = usePlayerActions();

  const elapsedRef = useRef<HTMLSpanElement>(null);
  const totalRef = useRef<HTMLSpanElement>(null);
  const stampTimeRef = useRef<HTMLSpanElement>(null);

  useProgressFrames((seconds) => {
    const readout = progressReadout(seconds, duration, "elapsed-total");
    writeText(elapsedRef.current, readout.lead);
    writeText(totalRef.current, readout.trail);
    writeText(stampTimeRef.current, formatTimecode(Math.round(seconds * 1000)));
  });

  return (
    <div
      data-slot={"now-playing-keyboard-mini-bar"}
      data-base-ui-swipe-ignore
      className={cn(
        "relative z-1 flex min-h-11 shrink-0 items-center justify-between gap-2 border-t border-rule",
        "bg-[color-mix(in_oklab,var(--paper)_82%,transparent)] backdrop-blur-xs",
        "pr-[max(var(--gutter),env(safe-area-inset-right))] pl-[max(var(--gutter),env(safe-area-inset-left))]",
        !bare && "on-art"
      )}
    >
      <div className={"flex min-w-0 items-center gap-1.5"}>
        <IconButton
          variant={"play"}
          size={"touch"}
          aria-label={isPlaying ? "Pause" : "Play"}
          className={"-ml-2 coarse:min-h-11 coarse:min-w-11"}
          onPointerDown={preserveFocus}
          onMouseDown={preserveFocus}
          onClick={togglePlay}
        >
          <PlayGlyph playing={isPlaying} />
        </IconButton>

        <span
          className={"font-mono text-small text-ink tabular-nums select-none"}
        >
          <span ref={elapsedRef}>0:00</span>
          <span className={"mx-1 text-ink-faint"} aria-hidden>
            /
          </span>
          <span ref={totalRef} className={"text-ink-soft"}>
            --:--
          </span>
        </span>
      </div>

      <button
        type={"button"}
        onPointerDown={preserveFocus}
        onMouseDown={preserveFocus}
        onClick={onStamp}
        className={cn(
          "inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-xs border border-rule-strong",
          "bg-[color-mix(in_oklab,var(--paper)_68%,transparent)] px-2.5 font-mono text-micro text-ink tabular-nums motion-ink",
          "hover:border-ink-faint hover:text-ink",
          "focus-visible:ring-2 focus-visible:ring-art/40 focus-visible:outline-hidden",
          "coarse:min-h-11 [&_svg]:size-3.5"
        )}
      >
        <Clock aria-hidden className={"text-art"} />
        <span>
          Stamp{" "}
          <span ref={stampTimeRef} className={"tabular-nums"}>
            0:00
          </span>
        </span>
      </button>
    </div>
  );
}
