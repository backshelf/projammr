"use client";

import { keyedByContent } from "@workspace/ui/lib/keyed";
import type { HeatmapDay } from "@workspace/api/api";
import { LABEL } from "@workspace/ui/lib/shell";
import {
  glyphForSaves,
  glyphTierForSaves,
  heatmapCells,
  heatmapDays,
  type HeatmapCell,
} from "@workspace/ui/lib/heatmap";
import { cn } from "@workspace/ui/lib/utils";
import { useEffect, useRef, type CSSProperties } from "react";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

export type HeatmapProps = {
  days: HeatmapDay[];
  from: Date;
  to: Date;
  /** Drops the month-label row and the weekday-initials column, leaving the
   *  bare grid — for a small inline placement (the track rail) where those
   *  labels would cost more width than they earn. */
  compact?: boolean;
  /** The `YYYY-MM-DD` day drawn as picked. */
  selectedDay?: string;
  /** Makes the grid interactive. Fires with the clicked day, including the
   *  one already selected — clearing a selection is the caller's decision,
   *  since only it knows where that state lives. */
  onSelectDay?: (day: string) => void;
  /** `"strip"` draws the days from `from` to `to` in one row, with no
   *  padding back to Sunday, no month row and no weekday column (`compact` is
   *  implied) — for a short window such as a week, where the grid would be a
   *  single column. Default `"grid"`. */
  layout?: "grid" | "strip";
  /** Rises the dated cells left to right on mount, each growing from the
   *  baseline as a waveform's bars do; motion-free under reduced motion. */
  sweep?: boolean;
  /** The day each week column starts on, the viewer's `format.weekStart`:
   *  0 Sunday (the default), 1 Monday, 6 Saturday. */
  weekStart?: 0 | 1 | 6;
  /** Render the compact glyph-density legend below the grid. */
  showLegend?: boolean;
};

const GLYPH_OPACITY = [
  "opacity-35",
  "opacity-55",
  "opacity-70",
  "opacity-85",
  "opacity-95",
  "opacity-100",
] as const;

const LEGEND_STEPS = [
  { glyph: "·", label: "0" },
  { glyph: "/", label: "1" },
  { glyph: "×", label: "2–3" },
  { glyph: "◎", label: "4–6" },
  { glyph: "□", label: "7–11" },
  { glyph: "■", label: "12+" },
] as const;

/** A year-scale activity grid: 7 rows (weekdays) by N week columns, coloured
 *  by the artwork channel so it inherits a project's accent (or reads as
 *  plain grey on a page with no artwork) with no palette hue of its own. A
 *  native `title` stands in for a per-cell tooltip — 365 grid cells is too
 *  many portals for one chart. A day with no saves still shows its cell:
 *  the artwork mix grounds on `--paper-sunk` rather than transparency, so the
 *  grid keeps its shape through a quiet month. Pure markup over pre-computed
 *  cells and no state of its own, so without `onSelectDay` it renders on the
 *  server; with one, each day becomes a keyboard-reachable button. */
export function Heatmap({
  days,
  from,
  to,
  compact = false,
  selectedDay,
  onSelectDay,
  layout = "grid",
  sweep = false,
  weekStart = 0,
  showLegend = false,
}: HeatmapProps) {
  const strip = layout === "strip";
  const bare = compact || strip;
  const cells: HeatmapCell[] = strip
    ? heatmapDays(days, from, to)
    : heatmapCells(days, from, to, weekStart);
  const weeks = Math.ceil(cells.length / 7);
  // Padding cells only lead, so a dated cell's place in the sweep is its
  // position past them.
  const datedCount = cells.filter((cell) => cell.day != null).length;
  const padding = cells.length - datedCount;
  const weekdays = WEEKDAYS.map((_, row) => WEEKDAYS[(row + weekStart) % 7]!);

  // A month label goes above the first week column whose first day falls in
  // that month, so each label marks where the month actually starts on the
  // grid rather than a fixed interval.
  const monthLabels = new Map<number, string>();
  let lastMonth = -1;
  for (let week = 0; week < weeks; week++) {
    const cell = cells[week * 7];
    if (cell?.day == null) continue;
    const month = new Date(cell.day).getUTCMonth();
    const label = MONTHS[month];
    if (month !== lastMonth && label !== undefined) {
      monthLabels.set(week, label);
      lastMonth = month;
    }
  }

  const scrollRef = useRef<HTMLDivElement>(null);

  // Start wide calendar grids scrolled to the right edge so phones land on
  // today's week rather than twelve months ago.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || strip) return;
    if (el.scrollWidth > el.clientWidth) {
      el.scrollLeft = el.scrollWidth - el.clientWidth;
    }
  }, [strip, weeks]);

  // A year of columns is wider than most containers it sits in, and the grid
  // is fixed-width by nature — there is nothing to reflow. The outer box takes
  // the column's width and scrolls the grid inside it, so the last weeks stay
  // reachable instead of painting outside the content edge. Interactive cells
  // use 24px boxes with 4px gaps via `--hm-cell` / `--hm-gap` so month headers,
  // weekday labels and day buttons stay aligned without overlapping targets.
  return (
    <div
      ref={scrollRef}
      data-slot="heatmap-scroll"
      className={cn(
        "max-w-full overflow-x-auto [--hm-cell:11px] [--hm-gap:3px]",
        onSelectDay && "[--hm-cell:24px] [--hm-gap:4px]"
      )}
    >
      <div className="inline-flex flex-col gap-1">
        {!bare && (
          <div
            className={`grid gap-(--hm-gap) pl-5 ${LABEL} text-ink-soft`}
            style={{
              gridTemplateColumns: `repeat(${weeks}, var(--hm-cell))`,
            }}
          >
            {Array.from({ length: weeks }, (_, week) => (
              <span key={week} className="leading-none">
                {monthLabels.get(week) ?? ""}
              </span>
            ))}
          </div>
        )}
        <div className="flex gap-1">
          {/* Fixed at w-4 so the month row above clears it with pl-5: the
            initials plus the gap-1 beside them. */}
          {!bare && (
            <div
              className={`grid w-4 grid-rows-7 gap-(--hm-gap) ${LABEL} text-ink-soft`}
            >
              {weekdays.map((weekday, row) => (
                <span
                  key={weekday}
                  className="flex h-(--hm-cell) items-center leading-none"
                >
                  {row % 2 === 1 ? weekday[0] : ""}
                </span>
              ))}
            </div>
          )}
          <div
            className={
              strip
                ? "grid grid-flow-col grid-rows-1 gap-(--hm-gap)"
                : "grid grid-flow-col grid-rows-7 gap-(--hm-gap)"
            }
            style={
              sweep
                ? ({
                    gridAutoColumns: "var(--hm-cell)",
                    "--n": datedCount,
                  } as CSSProperties)
                : { gridAutoColumns: "var(--hm-cell)" }
            }
          >
            {keyedByContent(cells, (cell) => cell.day ?? "pad").map(
              ({ key, item: cell }, index) => {
                if (cell.day == null) {
                  return <i key={key} className="size-(--hm-cell)" />;
                }

                const day = cell.day;
                const label = `${day}: ${cell.saves} save${cell.saves === 1 ? "" : "s"}`;
                const tier = glyphTierForSaves(cell.saves);
                const glyph = glyphForSaves(cell.saves);
                const style = {
                  "--level": cell.level,
                  ...(sweep && { "--i": index - padding }),
                } as CSSProperties;
                const className = cn(
                  "flex size-(--hm-cell) items-center justify-center rounded-[2px] font-mono text-micro leading-none not-italic select-none",
                  tier === 0 ? "text-ink-faint" : "text-art",
                  GLYPH_OPACITY[tier],
                  sweep && "heatmap__cell--sweep",
                  onSelectDay &&
                    "motion-press hover:scale-125 focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-1 focus-visible:outline-art coarse:text-small",
                  day === selectedDay &&
                    "bg-art/15 outline outline-1 outline-offset-1 outline-art"
                );

                // A quiet day is worth picking too — "nothing saved then" is an
                // answer — so every dated cell is a target, not just the lit ones.
                return onSelectDay ? (
                  <button
                    key={day}
                    type="button"
                    title={label}
                    aria-label={label}
                    aria-pressed={day === selectedDay}
                    onClick={() => onSelectDay(day)}
                    style={style}
                    className={className}
                  >
                    <span aria-hidden="true">{glyph}</span>
                  </button>
                ) : (
                  <i
                    key={day}
                    title={label}
                    style={style}
                    className={className}
                  >
                    <span aria-hidden="true">{glyph}</span>
                  </i>
                );
              }
            )}
          </div>
        </div>
        {showLegend && !bare && (
          <div
            role="group"
            aria-label="Activity glyph legend"
            className="mt-1 flex flex-wrap items-center gap-3 pl-5 font-mono text-micro text-ink-soft"
          >
            {LEGEND_STEPS.map((step, idx) => (
              <span
                key={step.glyph}
                className="inline-flex items-center gap-1 tabular-nums"
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    idx === 0 ? "text-ink-faint" : "text-art",
                    GLYPH_OPACITY[idx]
                  )}
                >
                  {step.glyph}
                </span>
                <span>{step.label}</span>
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
