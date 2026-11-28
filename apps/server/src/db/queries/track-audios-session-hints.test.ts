import { describe, expect, it } from "bun:test";
import { DEFAULT_PROJECT_POLICY } from "./project-policy.js";
import { settleKeyMode, settleTempoOctave } from "./track-audios.js";

const settle = (
  detected: { bpm: number; beatOffsetMs: number },
  sessionTempo: string | null
) =>
  settleTempoOctave(
    detected,
    sessionTempo,
    DEFAULT_PROJECT_POLICY.audio.tempoKeyCorrectionPercent
  );

describe("settleTempoOctave", () => {
  it("doubles or halves a detected tempo within the octave window and wraps beatOffsetMs on doubling", () => {
    const doubled = settle({ bpm: 67.6, beatOffsetMs: 500 }, "135");
    expect(doubled.bpm).toBe(135.2);
    const periodMs = 60000 / doubled.bpm;
    expect(doubled.beatOffsetMs).toBe(Math.floor(500 % periodMs));

    // Keeps doubled beat offset a whole millisecond.
    expect(settle({ bpm: 70, beatOffsetMs: 700 }, "140")).toEqual({
      bpm: 140,
      beatOffsetMs: 271,
    });

    // Halving preserves beatOffsetMs as-is.
    expect(settle({ bpm: 270, beatOffsetMs: 123 }, "135")).toEqual({
      bpm: 135,
      beatOffsetMs: 123,
    });
  });

  it("leaves tempo unchanged outside the window, when already matching, or with invalid session tempo, and honours custom windows", () => {
    expect(settle({ bpm: 136, beatOffsetMs: 100 }, "135").bpm).toBe(136);
    expect(settle({ bpm: 90, beatOffsetMs: 100 }, "135").bpm).toBe(90);
    expect(settle({ bpm: 67.6, beatOffsetMs: 100 }, null).bpm).toBe(67.6);
    expect(settle({ bpm: 67.6, beatOffsetMs: 100 }, "andante").bpm).toBe(67.6);
    expect(settle({ bpm: 67.6, beatOffsetMs: 100 }, "0").bpm).toBe(67.6);
    expect(settle({ bpm: 67.6, beatOffsetMs: 100 }, "-135").bpm).toBe(67.6);

    expect(
      settleTempoOctave({ bpm: 67.6, beatOffsetMs: 100 }, "135", 0.1).bpm
    ).toBe(67.6);
    expect(
      settleTempoOctave({ bpm: 64, beatOffsetMs: 100 }, "135", 6).bpm
    ).toBe(128);
  });
});

describe("settleKeyMode", () => {
  it("settles between relative major and minor keys case-insensitively", () => {
    expect(settleKeyMode("A minor", { rootNote: "C", scale: "Major" })).toBe(
      "C major"
    );
    expect(settleKeyMode("A minor", { rootNote: "C", scale: "major" })).toBe(
      "C major"
    );
    expect(settleKeyMode("C major", { rootNote: "A", scale: "Minor" })).toBe(
      "A minor"
    );
  });

  it("leaves non-relative, modal, or unset session keys unchanged", () => {
    expect(settleKeyMode("D major", { rootNote: "C", scale: "Major" })).toBe(
      "D major"
    );
    expect(settleKeyMode("A minor", { rootNote: "C", scale: "Dorian" })).toBe(
      "A minor"
    );
    expect(settleKeyMode("A minor", { rootNote: null, scale: null })).toBe(
      "A minor"
    );
  });
});
