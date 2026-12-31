/**
 * One save's Arrangement as dit reads it (`dit_core::Arrangement`), and the
 * arithmetic of drawing it as a map: which rows there are, how they shrink,
 * where the bar numbers and section names fall, which clip is under a point
 * and what the map says in words. Times are absolute beats.
 */

import { pluralizeCount } from "./format.js";
import type { RulerConfig } from "./ruler.js";

export type ArrangementClip = {
  start: number;
  end: number;
  name?: string;
  color?: string;
  muted?: boolean;
};

export type ArrangementTrack = {
  id?: number;
  name: string;
  kind: "audio" | "midi" | "return" | "group" | "master" | "other";
  color?: string;
  groupId?: number;
  clips: ArrangementClip[];
};

export type ArrangementLocator = { beat: number; name: string };

export type Arrangement = {
  /** The end of the last arrangement clip; 0 with none. */
  lengthBeats: number;
  beatsPerBar: number;
  timeSignature?: string;
  tempo?: string;
  /** The tempo is automated, so no duration follows from `tempo`. */
  tempoChanges: boolean;
  locators: ArrangementLocator[];
  tracks: ArrangementTrack[];
  /** Something was cut to fit dit's caps. */
  truncated: boolean;
};

/** The tallest the rows stand together, and the tallest one row is. */
export const MAP_HEIGHT_PX = 240;
export const ROW_HEIGHT_PX = 10;

/** A clip's end can sit a rounding error past a bar line. */
const EPSILON = 1e-6;

/** How many whole bars the Arrangement runs to. */
export function barCount({ lengthBeats, beatsPerBar }: Arrangement): number {
  return Math.ceil(lengthBeats / beatsPerBar - EPSILON);
}

/** The bars a clip covers, both ends included, numbered from 1. */
export function barsOfClip(
  clip: ArrangementClip,
  beatsPerBar: number
): [first: number, last: number] {
  const first = Math.floor(clip.start / beatsPerBar + EPSILON) + 1;
  return [first, Math.max(first, Math.ceil(clip.end / beatsPerBar - EPSILON))];
}

/** The tracks that have a row: those with clips, in set order. */
export function mapRows(arrangement: Arrangement): ArrangementTrack[] {
  return arrangement.tracks.filter((track) => track.clips.length > 0);
}

/** A row's height, shrinking so that every row fits in `MAP_HEIGHT_PX`. */
export function rowHeight(rows: number): number {
  return Math.min(ROW_HEIGHT_PX, MAP_HEIGHT_PX / Math.max(1, rows));
}

/**
 * How long the song plays, or null where the set cannot say: no tempo, a
 * tempo that is automated, or nothing in the Arrangement.
 */
export function durationMs(arrangement: Arrangement): number | null {
  const tempo = Number(arrangement.tempo);
  if (
    arrangement.tempoChanges ||
    !(tempo > 0) ||
    !(arrangement.lengthBeats > 0)
  )
    return null;
  return (arrangement.lengthBeats * 60_000) / tempo;
}

/** "108 bars", "about 2:35", "9 sections": what is known, in that order. */
export function arrangementFacts(
  arrangement: Arrangement,
  format: {
    number: (value: number) => string;
    duration: (ms: number) => string;
  }
): string[] {
  const bars = barCount(arrangement);
  const length = durationMs(arrangement);
  const sections = arrangement.locators.length;
  return [
    `${format.number(bars)} ${bars === 1 ? "bar" : "bars"}`,
    ...(length === null ? [] : [`about ${format.duration(length)}`]),
    ...(sections > 0 ? [pluralizeCount(sections, "section")] : []),
  ];
}

/** The fewest pixels between two bar numbers. */
const STOP_GAP_PX = 48;

/**
 * Bar numbers along a map `widthPx` wide: every 1, 2, 4, 8… bars from bar 1,
 * as close as they stay readable. The ruler runs in beats over whole bars.
 */
export function barRuler(
  arrangement: Arrangement,
  widthPx: number,
  format: (bar: number) => string
): RulerConfig {
  const { beatsPerBar } = arrangement;
  const bars = barCount(arrangement);
  let step = 1;
  while ((widthPx * step) / bars < STOP_GAP_PX && step < bars) step *= 2;
  const stops: number[] = [];
  for (let bar = 0; bar < bars; bar += step) stops.push(bar * beatsPerBar);
  return {
    min: 0,
    max: bars * beatsPerBar,
    stops,
    format: (beat) => format(Math.round(beat / beatsPerBar) + 1),
  };
}

export type SectionLabel = {
  name: string;
  /** Where it starts, and the room it has, in pixels. */
  x: number;
  width: number;
};

/** The label face's advance with its tracking, and the gap kept after a name. */
const CHAR_PX = 8.5;
const LABEL_GAP_PX = 8;
/** A name longer than this is cut short rather than crowding out the next. */
const LABEL_CHARS = 16;
/** Less room than this names nothing. */
const LABEL_FLOOR_PX = 3 * CHAR_PX;

/**
 * The section names that fit along a map `widthPx` wide over `spanBeats`:
 * left to right, a name that would run into the one before it is dropped.
 */
export function sectionLabels(
  locators: readonly ArrangementLocator[],
  spanBeats: number,
  widthPx: number
): SectionLabel[] {
  const kept: { name: string; x: number }[] = [];
  let taken = 0;
  for (const { beat, name } of locators) {
    const x = (beat / spanBeats) * widthPx;
    const wanted = Math.min(name.length, LABEL_CHARS) * CHAR_PX;
    if (x < taken || widthPx - x < Math.min(wanted, LABEL_FLOOR_PX)) continue;
    kept.push({ name, x });
    taken = x + wanted + LABEL_GAP_PX;
  }
  // The estimate only chooses the names; each has all the room up to the next.
  return kept.map(({ name, x }, index) => ({
    name,
    x,
    width: (kept[index + 1] ? kept[index + 1]!.x - LABEL_GAP_PX : widthPx) - x,
  }));
}

/**
 * The clip of one row at `beat`, else the nearest within `slack` beats, so a
 * clip too short to point at can still be read. -1 with none.
 */
export function clipAt(
  clips: readonly ArrangementClip[],
  beat: number,
  slack = 0
): number {
  let found = -1;
  let nearest = slack;
  clips.forEach((clip, index) => {
    const away = Math.max(0, clip.start - beat, beat - clip.end);
    if (away <= nearest) {
      found = index;
      nearest = away;
    }
  });
  return found;
}

/** A clip's place in the map: its row and its place along it. */
export type ClipPlace = { row: number; clip: number };

/**
 * Where an arrow key takes the reader from `place`: along a track with left
 * and right, and with up and down to the clip nearest in time on the next
 * track. Null for any other key.
 */
export function stepClip(
  rows: readonly ArrangementTrack[],
  place: ClipPlace,
  key: string
): ClipPlace | null {
  const clips = rows[place.row]!.clips;
  const clamp = (value: number, length: number) =>
    Math.max(0, Math.min(length - 1, value));
  switch (key) {
    case "ArrowLeft":
      return { row: place.row, clip: clamp(place.clip - 1, clips.length) };
    case "ArrowRight":
      return { row: place.row, clip: clamp(place.clip + 1, clips.length) };
    case "Home":
      return { row: place.row, clip: 0 };
    case "End":
      return { row: place.row, clip: clips.length - 1 };
    case "ArrowUp":
    case "ArrowDown": {
      const row = clamp(place.row + (key === "ArrowUp" ? -1 : 1), rows.length);
      return {
        row,
        clip: clipAt(rows[row]!.clips, clips[place.clip]!.start, Infinity),
      };
    }
    default:
      return null;
  }
}

/** What a screen reader hears in place of the drawing. */
export function arrangementSummary(
  arrangement: Arrangement,
  facts: readonly string[]
): string {
  const sections = arrangement.locators
    .map(
      ({ beat, name }) =>
        `${name} at bar ${Math.floor(beat / arrangement.beatsPerBar + EPSILON) + 1}`
    )
    .join(", ");
  const tracks = pluralizeCount(mapRows(arrangement).length, "track");
  return [
    `Arrangement: ${facts.join(", ")}, clips on ${tracks}.`,
    ...(sections ? [`Sections: ${sections}.`] : []),
  ].join(" ");
}
