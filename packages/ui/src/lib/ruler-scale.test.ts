import { describe, expect, it } from "bun:test";
import { loudnessRuler } from "@workspace/ui/components/loudness/loudness-scale";
import {
  DEFAULT_FORMAT_PREFS,
  defaultFormatters,
  formattersFor,
} from "@workspace/ui/lib/formatters";
import { tempoRuler } from "@workspace/session-diff/ruler";
import { markTitle, positionOf } from "./ruler-scale";

describe("ruler-scale", () => {
  it("positions values proportionally with end clamping and formats mark titles", () => {
    const ruler = loudnessRuler(-14);
    expect([
      positionOf(-40, -28, 0),
      positionOf(-28, -28, 0),
      positionOf(-14, -28, 0),
      positionOf(0, -28, 0),
      positionOf(10, -28, 0),
    ]).toEqual([0, 0, 50, 100, 100]);

    expect(markTitle(ruler, { value: -16.34, label: "v2" })).toBe(
      "v2 · −16.3 LUFS"
    );
    expect(markTitle(ruler, { value: -8, label: "v3" })).toBe("v3 · −8.0 LUFS");
    expect(
      markTitle({ ...ruler, unit: undefined }, { value: -16, label: "v2" })
    ).toBe("v2 · −16.0");
  });

  it("loudnessRuler spaces stops evenly and shifts only the reference line", () => {
    const spotify = loudnessRuler(-14);
    const apple = loudnessRuler(-16);
    expect(
      spotify.stops.map((lufs) => positionOf(lufs, spotify.min, spotify.max))
    ).toEqual([0, 25, 50, 75, 100]);
    expect(spotify.stops.map((lufs) => spotify.format(lufs))).toEqual([
      "−28",
      "−21",
      "−14",
      "−7",
      "0",
    ]);
    expect(apple.reference).toBe(-16);
    expect(apple.referenceTitle).toBe("Loudness reference: −16 LUFS");
    expect(apple.stops).toEqual(spotify.stops);
  });

  it("tempoRuler formats marks per viewer preferences without duplicating BPM", () => {
    const ruler = tempoRuler(defaultFormatters("UTC"));
    expect(positionOf(130, ruler.min, ruler.max)).toBe(50);
    expect(ruler.stops.map(ruler.format)).toEqual(["60", "100", "140", "180"]);
    expect(markTitle(ruler, { value: 127.8, label: "Intro" })).toBe(
      "Intro · 128 BPM"
    );

    const tenths = tempoRuler(
      formattersFor(
        {
          ...DEFAULT_FORMAT_PREFS,
          tempo: { rounding: "one-decimal", suffix: true },
        },
        "UTC"
      )
    );
    expect(markTitle(tenths, { value: 127.84, label: "Intro" })).toBe(
      "Intro · 127.8 BPM"
    );
    expect(tenths.format(100)).toBe("100");
  });
});
