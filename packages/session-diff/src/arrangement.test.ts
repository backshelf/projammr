import { describe, expect, test } from "bun:test";
import {
  type Arrangement,
  arrangementFacts,
  barRuler,
  clipAt,
  rowHeight,
  sectionLabels,
  stepClip,
} from "./arrangement.js";

const FORMAT = {
  number: String,
  duration: (ms: number) => `${Math.round(ms / 1000)}s`,
};

const song: Arrangement = {
  lengthBeats: 430,
  beatsPerBar: 4,
  tempo: "120",
  tempoChanges: false,
  locators: [
    { beat: 0, name: "Intro" },
    { beat: 64, name: "Drop" },
  ],
  tracks: [],
  truncated: false,
};

describe("arrangement map", () => {
  test("states the length in time only for a known, steady tempo", () => {
    expect(arrangementFacts(song, FORMAT)).toEqual([
      "108 bars",
      "about 215s",
      "2 sections",
    ]);
    for (const unsure of [{ tempoChanges: true }, { tempo: undefined }]) {
      expect(arrangementFacts({ ...song, ...unsure }, FORMAT)).toEqual([
        "108 bars",
        "2 sections",
      ]);
    }
  });

  test("numbers only as many bars as the width holds", () => {
    const ruler = barRuler(song, 360, String);
    expect(ruler.max).toBe(432);
    expect(ruler.stops.map(ruler.format)).toEqual([
      "1",
      "17",
      "33",
      "49",
      "65",
      "81",
      "97",
    ]);
  });

  test("drops a section name that would run into the one before", () => {
    const labels = sectionLabels(
      [
        { beat: 0, name: "Intro" },
        { beat: 4, name: "Lift" },
        { beat: 50, name: "Drop" },
        { beat: 100, name: "End" },
      ],
      100,
      300
    );
    expect(labels.map((l) => [l.name, l.x])).toEqual([
      ["Intro", 0],
      ["Drop", 150],
    ]);
  });

  test("shrinks rows so many tracks stay inside the map's height", () => {
    expect(rowHeight(4)).toBe(10);
    expect(rowHeight(80)).toBe(3);
  });

  test("finds the clip under a point and steps between tracks by time", () => {
    const rows: Arrangement["tracks"] = [
      {
        name: "a",
        kind: "audio",
        clips: [
          { start: 0, end: 4 },
          { start: 16, end: 17 },
        ],
      },
      {
        name: "b",
        kind: "midi",
        clips: [
          { start: 0, end: 8 },
          { start: 14, end: 20 },
        ],
      },
    ];
    expect(clipAt(rows[0]!.clips, 10)).toBe(-1);
    expect(clipAt(rows[0]!.clips, 15.5, 1)).toBe(1);
    expect(stepClip(rows, { row: 0, clip: 1 }, "ArrowDown")).toEqual({
      row: 1,
      clip: 1,
    });
  });
});
