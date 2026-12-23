"use client";

import {
  beatSeconds,
  DEFAULT_CIRCLE_LAYOUT,
  keyDots,
  keyDotSpacing,
  keyLabels,
  type KeyDot,
} from "@/components/collection/circle-of-fifths";
import {
  useCurrentTrack,
  useIsPlaying,
} from "@/components/music-player/player-hooks";
import { pluralizeCount } from "@workspace/session-diff/format";
import type { CollectionKeyTrack, CollectionTempo } from "@workspace/api/api";
import {
  FloatingNote,
  HOVER_NOTE_CLOSE_DELAY_MS,
} from "@workspace/ui/components/floating-note";
import { useFormat } from "@workspace/ui/components/format-provider";
import { keyParts } from "@workspace/session-diff/musical-key";
import { RailLabel } from "@workspace/ui/components/layout/rail";
import { AnimatePresence } from "@workspace/ui/lib/motion";
import { cn } from "@workspace/ui/lib/utils";
import { useEffect, useRef, useState } from "react";

const { cx, cy, outerR, innerR } = DEFAULT_CIRCLE_LAYOUT;

/** The drawing's 0..100 view units as a percentage of the wheel's box,
 *  rounded so the server's and the browser's float printing agree. */
const at = (x: number, y: number) => ({
  left: `${x.toFixed(2)}%`,
  top: `${y.toFixed(2)}%`,
});

/**
 * A collection's tonal spread as a shape rather than a list: the twelve major
 * keys around a hairline ring, a dot in the artwork colour per track at its
 * detected key, minor keys on an inner ring at their relative major's spoke.
 * "Mostly in G, with two in E minor" reads faster as a cluster of dots than
 * as a list of counts.
 *
 * While one of the collection's tracks plays, its dot swells and sends a ring
 * out once a beat at the track's detected tempo, so the wheel says which of
 * its keys is sounding. Hovering or focusing a dot names the track, its key
 * and its tempo.
 */
export function CollectionKeys({
  keys,
  tempo,
}: {
  keys: readonly CollectionKeyTrack[];
  tempo: CollectionTempo;
}) {
  const current = useCurrentTrack();
  const isPlaying = useIsPlaying();
  const [noted, setNoted] = useState<{
    dot: KeyDot;
    anchor: HTMLElement;
  } | null>(null);
  const noteHoveredRef = useRef(false);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cancelClose = () => {
    if (closeTimerRef.current !== null) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const scheduleClose = () => {
    cancelClose();
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null;
      if (!noteHoveredRef.current) setNoted(null);
    }, HOVER_NOTE_CLOSE_DELAY_MS);
  };

  const dismissNote = () => {
    cancelClose();
    noteHoveredRef.current = false;
    setNoted(null);
  };

  useEffect(() => cancelClose, []);

  const format = useFormat();
  const dots = keyDots(keys);
  const { spacedIds, hasClustered } = keyDotSpacing(dots);
  const bpms = new Map(tempo?.tracks.map((track) => [track.id, track.bpm]));
  // A detected key and tempo, as the viewer writes them: the key in their
  // notation, the tempo a whole figure unless they keep decimals.
  const keyOf = (dot: KeyDot) => {
    const { tonic, scale } = keyParts(dot.key);
    return format.key(tonic, scale) ?? dot.key;
  };
  const tempoOf = (bpm: number) =>
    format.tempo(bpm, { unit: true, whole: true });
  const playingId =
    isPlaying && current?.ownerType === "track" ? current.ownerId : null;

  return (
    <div>
      <RailLabel action={<span>{pluralizeCount(dots.length, "track")}</span>}>
        KEYS
      </RailLabel>
      <div
        role="group"
        aria-label="Detected keys"
        className="relative mx-auto mt-3 size-44"
      >
        <svg
          aria-hidden
          viewBox="0 0 100 100"
          className="absolute inset-0 size-full overflow-visible"
        >
          {[outerR, innerR].map((r) => (
            <circle
              key={r}
              cx={cx}
              cy={cy}
              r={r}
              fill="none"
              strokeWidth={1}
              vectorEffect="non-scaling-stroke"
              className="stroke-rule-strong"
            />
          ))}
        </svg>
        {keyLabels(format.keyNotation).map(({ x, y, label }) => (
          <span
            key={label}
            aria-hidden
            className="absolute -translate-x-1/2 -translate-y-1/2 font-mono text-micro leading-none text-ink-soft"
            style={at(x, y)}
          >
            {label}
          </span>
        ))}
        {dots.map((dot) => {
          const playing = dot.trackId === playingId;
          const bpm = bpms.get(dot.trackId);
          return (
            <button
              key={dot.trackId}
              type="button"
              aria-label={`${dot.title}, ${keyOf(dot)}${bpm ? `, ${tempoOf(bpm)}` : ""}`}
              data-playing={playing ? "" : undefined}
              className={cn(
                "absolute grid size-2.5 -translate-x-1/2 -translate-y-1/2 cursor-default place-items-center rounded-full bg-art motion-settle outline-none",
                "focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-1 focus-visible:ring-offset-paper data-playing:scale-150",
                dot.ring === "inner" && "size-2",
                spacedIds.has(dot.trackId) && "hit-target-24",
                "coarse:after:absolute coarse:after:-inset-4 coarse:after:content-['']"
              )}
              style={at(dot.x, dot.y)}
              onPointerEnter={(e) => {
                cancelClose();
                setNoted({ dot, anchor: e.currentTarget });
              }}
              onPointerLeave={scheduleClose}
              onFocus={(e) => {
                cancelClose();
                setNoted({ dot, anchor: e.currentTarget });
              }}
              onBlur={() => {
                if (!noteHoveredRef.current) {
                  cancelClose();
                  setNoted(null);
                }
              }}
            >
              {playing && bpm && (
                <span
                  aria-hidden
                  className="key-beat pointer-events-none absolute inset-0 rounded-full border border-art"
                  style={{ ["--beat" as string]: `${beatSeconds(bpm)}s` }}
                />
              )}
            </button>
          );
        })}
      </div>
      <p className="mt-3 text-center text-micro text-ink-faint">
        Major outside, minor inside
      </p>
      {hasClustered && (
        <details className="mt-2">
          <summary className="flex min-h-6 cursor-pointer items-center justify-center rounded-sm px-2 text-micro text-ink-soft motion-ink outline-none select-none hover:text-ink focus-visible:ring-2 focus-visible:ring-ring/30">
            Track keys ({dots.length})
          </summary>
          <ul
            aria-label="Track keys"
            className="mt-1.5 flex flex-col gap-0.5 border-t border-rule pt-1.5"
          >
            {dots.map((dot) => {
              const bpm = bpms.get(dot.trackId);
              return (
                <li
                  key={dot.trackId}
                  className="flex min-h-6 items-center justify-between gap-2 text-micro"
                >
                  <span className="truncate text-ink">{dot.title}</span>
                  <span className="shrink-0 font-mono text-ink-soft tabular-nums">
                    {keyOf(dot)}
                    {bpm ? ` · ${tempoOf(bpm)}` : ""}
                  </span>
                </li>
              );
            })}
          </ul>
        </details>
      )}
      <AnimatePresence>
        {noted && (
          <FloatingNote
            key="key-note"
            anchor={noted.anchor}
            placement="above"
            className="p-2.5 px-3"
            onPointerEnter={() => {
              cancelClose();
              noteHoveredRef.current = true;
            }}
            onPointerLeave={() => {
              noteHoveredRef.current = false;
              scheduleClose();
            }}
            onDismiss={dismissNote}
          >
            <p className="text-small text-ink">{noted.dot.title}</p>
            <p className="text-micro text-ink-soft tabular-nums">
              {keyOf(noted.dot)}
              {bpms.has(noted.dot.trackId) &&
                ` · ${tempoOf(bpms.get(noted.dot.trackId)!)}`}
            </p>
          </FloatingNote>
        )}
      </AnimatePresence>
    </div>
  );
}
