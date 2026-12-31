"use client";

import {
  type Arrangement,
  type ArrangementTrack,
  type ClipPlace,
  arrangementFacts,
  arrangementSummary,
  barRuler,
  barsOfClip,
  clipAt,
  mapRows,
  rowHeight,
  sectionLabels,
  stepClip,
} from "@workspace/session-diff/arrangement";
import { useFormat } from "@workspace/ui/components/format-provider";
import { positionOf } from "@workspace/ui/lib/ruler-scale";
import { LABEL } from "@workspace/ui/lib/shell";
import { cn } from "@workspace/ui/lib/utils";
import {
  type FocusEvent,
  type KeyboardEvent,
  type PointerEvent,
  memo,
  useCallback,
  useState,
} from "react";

/** The width assumed until the map has been measured. */
const ASSUMED_WIDTH_PX = 720;
/** How far from a clip a pointer still reads it. */
const REACH_PX = 6;
/** The share of a row left as air between it and the next. */
const ROW_GAP = 0.2;

const INK_EDGE = "color-mix(in oklab, var(--ink) 14%, transparent)";

/**
 * Every row's clips as one path per colour and muting, so a set of a thousand
 * clips is a few hundred nodes. `x` is in beats and `y` in rows.
 */
const Clips = memo(function Clips({
  rows,
  span,
}: {
  rows: ArrangementTrack[];
  span: number;
}) {
  return rows.map((track, row) => {
    const paths = new Map<
      string,
      { color?: string; muted: boolean; d: string }
    >();
    for (const clip of track.clips) {
      const color = clip.color ?? track.color;
      const muted = clip.muted === true;
      const key = `${color}:${muted}`;
      const path = paths.get(key) ?? { color, muted, d: "" };
      paths.set(key, path);
      // A sliver of paper keeps two clips that touch apart.
      const length = clip.end - clip.start;
      const width = length - Math.min(length * 0.2, span / 1000);
      path.d += `M${clip.start} ${row + ROW_GAP / 2}h${width}v${1 - ROW_GAP}h${-width}z`;
    }
    return [...paths].map(([key, { color, muted, d }]) => (
      <path
        key={`${track.id ?? track.name}:${key}`}
        d={d}
        data-muted={muted || undefined}
        fill={color ?? "var(--ink-faint)"}
        fillOpacity={muted ? 0.3 : 1}
        stroke={INK_EDGE}
        strokeWidth={0.5}
        vectorEffect="non-scaling-stroke"
      />
    ));
  });
});

/** "bar 5", "bars 17–24". */
function barWords([first, last]: [number, number]): string {
  return first === last ? `bar ${first}` : `bars ${first}–${last}`;
}

function Drawing({
  arrangement,
  rows,
  facts,
  still,
}: {
  arrangement: Arrangement;
  rows: ArrangementTrack[];
  facts: string[];
  still: boolean;
}) {
  const format = useFormat();
  const [width, setWidth] = useState(ASSUMED_WIDTH_PX);
  const [place, setPlace] = useState<ClipPlace | null>(null);

  const measure = useCallback((node: HTMLDivElement) => {
    const observer = new ResizeObserver(([entry]) => {
      if (entry && entry.contentRect.width > 0)
        setWidth(entry.contentRect.width);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const ruler = barRuler(arrangement, width, format.number);
  const labels = sectionLabels(arrangement.locators, ruler.max, width);
  const height = rows.length * rowHeight(rows.length);
  const summary = arrangementSummary(arrangement, facts);
  // A reload can bring fewer rows than the reader was on.
  const track = place ? rows[place.row] : undefined;
  const clip = place ? track?.clips[place.clip] : undefined;

  const read = (event: PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const row = Math.min(
      rows.length - 1,
      Math.max(
        0,
        Math.floor(((event.clientY - box.top) / box.height) * rows.length)
      )
    );
    const beat = ((event.clientX - box.left) / box.width) * ruler.max;
    const found = clipAt(
      rows[row]!.clips,
      beat,
      (REACH_PX / box.width) * ruler.max
    );
    setPlace(found < 0 ? null : { row, clip: found });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const next = stepClip(rows, clip ? place! : { row: 0, clip: 0 }, event.key);
    if (!next) return;
    event.preventDefault();
    setPlace(clip ? next : { row: 0, clip: 0 });
  };

  return (
    <div ref={measure} className="select-none">
      {labels.length > 0 && (
        <div aria-hidden className="relative h-4 overflow-hidden">
          {labels.map((label) => (
            <span
              key={`${label.x}:${label.name}`}
              data-slot="section-name"
              className={cn(
                LABEL,
                "absolute top-0 block truncate leading-4 text-ink-soft"
              )}
              style={{
                left: `${(label.x / width) * 100}%`,
                maxWidth: `${(label.width / width) * 100}%`,
              }}
            >
              {label.name}
            </span>
          ))}
        </div>
      )}
      <div
        {...(still
          ? { role: "img", "aria-label": summary }
          : {
              role: "application",
              "aria-roledescription": "arrangement map",
              "aria-label": `${summary} Arrow keys read the clips.`,
              tabIndex: 0,
              onKeyDown,
              onFocus: (event: FocusEvent<HTMLDivElement>) => {
                if (!clip && event.currentTarget.matches(":focus-visible"))
                  setPlace({ row: 0, clip: 0 });
              },
              onBlur: () => setPlace(null),
            })}
        className="rounded-sm border-b border-rule-strong outline-none focus-visible:focus-ring"
      >
        <svg
          aria-hidden
          viewBox={`0 0 ${ruler.max} ${rows.length}`}
          preserveAspectRatio="none"
          width="100%"
          height={height}
          className="block"
          onPointerMove={read}
          onPointerDown={read}
          onPointerLeave={(event) => {
            // A finger lifting keeps what it tapped on screen.
            if (event.pointerType === "mouse") setPlace(null);
          }}
        >
          {arrangement.locators.map((locator) => (
            <line
              key={`${locator.beat}:${locator.name}`}
              x1={locator.beat}
              x2={locator.beat}
              y1={0}
              y2={rows.length}
              stroke="var(--rule-strong)"
              vectorEffect="non-scaling-stroke"
            />
          ))}
          <Clips rows={rows} span={ruler.max} />
          {clip && (
            <rect
              data-slot="active-clip"
              x={clip.start}
              y={place!.row}
              width={clip.end - clip.start}
              height={1}
              fill="none"
              stroke="var(--ink)"
              strokeWidth={1.5}
              vectorEffect="non-scaling-stroke"
            />
          )}
        </svg>
      </div>
      <div aria-hidden className="relative h-4 overflow-hidden">
        {ruler.stops.map((stop) => (
          <span
            key={stop}
            className="absolute top-0 border-l border-rule-strong pl-1 font-mono text-micro leading-4 text-ink-faint tabular-nums"
            style={{ left: `${positionOf(stop, ruler.min, ruler.max)}%` }}
          >
            {ruler.format(stop)}
          </span>
        ))}
      </div>
      {!still && (
        <p
          aria-live="polite"
          aria-atomic="true"
          data-slot="clip-readout"
          className="mt-1 flex min-h-5 min-w-0 gap-2 text-micro text-ink-soft"
        >
          {track && clip ? (
            <>
              <span className="truncate font-medium text-ink">
                {track.name}
              </span>
              {clip.name && <span className="truncate">{clip.name}</span>}
              <span className="shrink-0 font-mono tabular-nums">
                {barWords(barsOfClip(clip, arrangement.beatsPerBar))}
                {clip.muted && " · muted"}
              </span>
            </>
          ) : null}
        </p>
      )}
    </div>
  );
}

/**
 * A set's Arrangement as a map, like the overview strip in Live: a thin row
 * per track with clips, in set order, the clips as blocks in their own
 * colour, section names from the locators along the top and bar numbers under
 * it, led by a line saying how long the song is. `still` draws it as a
 * picture, with nothing to focus or read out, for a page that ships no script.
 */
export function ArrangementMap({
  arrangement,
  sessionClips,
  note,
  still = false,
  className,
}: {
  arrangement: Arrangement;
  /** How many clips the set holds, for one with nothing in the Arrangement. */
  sessionClips?: number;
  /** Which save this is, where it is not the newest. */
  note?: string;
  still?: boolean;
  className?: string;
}) {
  const format = useFormat();
  const rows = mapRows(arrangement);

  if (rows.length === 0) {
    return (
      <p className={cn("text-small text-ink-soft", className)}>
        Nothing in the Arrangement yet
        {sessionClips
          ? ` · ${format.number(sessionClips)} ${sessionClips === 1 ? "clip" : "clips"} in Session View`
          : ""}
        {note ? ` · ${note}` : ""}
      </p>
    );
  }

  const facts = arrangementFacts(arrangement, format);
  return (
    <div className={cn("min-w-0", className)}>
      <p className="mb-2 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <span className="font-mono text-small text-ink tabular-nums">
          {facts.join(" · ")}
        </span>
        {(note || arrangement.truncated) && (
          <span className="text-micro text-ink-soft">
            {[note, arrangement.truncated && "Not every clip is drawn"]
              .filter(Boolean)
              .join(" · ")}
          </span>
        )}
      </p>
      <Drawing
        arrangement={arrangement}
        rows={rows}
        facts={facts}
        still={still}
      />
    </div>
  );
}
