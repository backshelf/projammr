import { describe, expect, it } from "bun:test";
import {
  circleOfFifthsPosition,
  keyParts,
  parseMusicalKey,
  spellKey,
  spokeLabel,
} from "./musical-key.js";

describe("musical-key", () => {
  it("splits keys into tonic and scale, including multi-word scales and missing halves", () => {
    expect(keyParts("C# Major")).toEqual({ tonic: "C#", scale: "Major" });
    expect(keyParts("F♯ minor")).toEqual({ tonic: "F♯", scale: "minor" });
    expect(keyParts("D Harmonic Minor")).toEqual({
      tonic: "D",
      scale: "Harmonic Minor",
    });
    expect(keyParts("E")).toEqual({ tonic: "E", scale: null });
    expect(keyParts("")).toEqual({ tonic: null, scale: null });
  });

  it("spells keys across sharps, flats, Camelot, and Open Key with plain fallback", () => {
    expect(spellKey("C#", "Major", "sharps")).toBe("C# Major");
    expect(spellKey("C#", "Major", "flats")).toBe("D♭ Major");
    expect(spellKey("A♯", "minor", "flats")).toBe("B♭ minor");
    expect(spellKey("C", "Major", "flats")).toBe("C Major");
    expect(spellKey("C", "Major", "camelot")).toBe("8B");
    expect(spellKey("A", "minor", "camelot")).toBe("8A");
    expect(spellKey("C#", "Major", "camelot")).toBe("3B");
    expect(spellKey("C", "Major", "openkey")).toBe("1d");
    expect(spellKey("F♯", "minor", "openkey")).toBe("4m");

    expect(spellKey("D", "Dorian", "camelot")).toBe("D Dorian");
    expect(spellKey("H", "major", "camelot")).toBe("H major");
    expect(spellKey("E", null, "sharps")).toBe("E");
    expect(spellKey(null, "Phrygian", "flats")).toBe("Phrygian");
    expect(spellKey(null, null, "camelot")).toBeNull();
    expect(spellKey("", undefined, "openkey")).toBeNull();
  });

  it("labels circle-of-fifths spokes in each notation", () => {
    expect([0, 7].map((i) => spokeLabel(i, "sharps"))).toEqual(["C", "C♯"]);
    expect([0, 7].map((i) => spokeLabel(i, "flats"))).toEqual(["C", "D♭"]);
    expect([0, 7].map((i) => spokeLabel(i, "camelot"))).toEqual(["8B", "3B"]);
    expect([0, 7].map((i) => spokeLabel(i, "openkey"))).toEqual(["1d", "8d"]);
  });

  it("parses sharp and flat keys to canonical sharp tonics and rejects unrecognised modes", () => {
    expect(parseMusicalKey("F♯ minor")).toEqual({
      tonic: "F♯",
      scale: "minor",
    });
    expect(parseMusicalKey("C# Major")).toEqual({
      tonic: "C♯",
      scale: "major",
    });
    expect(parseMusicalKey("Bb minor")).toEqual({
      tonic: "A♯",
      scale: "minor",
    });
    expect(parseMusicalKey("Eb Major")).toEqual({
      tonic: "D♯",
      scale: "major",
    });
    expect(parseMusicalKey("Ab minor")).toEqual({
      tonic: "G♯",
      scale: "minor",
    });
    expect(parseMusicalKey("Db Major")).toEqual({
      tonic: "C♯",
      scale: "major",
    });
    expect(parseMusicalKey("Gb Major")).toEqual({
      tonic: "F♯",
      scale: "major",
    });
    expect(parseMusicalKey("B♭ minor")).toEqual({
      tonic: "A♯",
      scale: "minor",
    });
    expect(spellKey("Bb", "minor", "camelot")).toBe("3A");
    expect(spellKey("Eb", "Major", "openkey")).toBe("10d");
    expect(spellKey("Bb", "minor", "flats")).toBe("B♭ minor");
    expect(spellKey("Bb", "minor", "sharps")).toBe("A♯ minor");
    expect(spellKey("D♭", "Major", "sharps")).toBe("C♯ Major");
    expect(parseMusicalKey("E# minor")).toEqual({ tonic: "F", scale: "minor" });
    expect(parseMusicalKey("B# Major")).toEqual({ tonic: "C", scale: "major" });
    expect(spellKey("E#", "minor", "sharps")).toBe("F minor");
    expect(spellKey("B#", "Major", "camelot")).toBe("8B");

    expect(parseMusicalKey("C")).toBeNull();
    expect(parseMusicalKey("C dorian")).toBeNull();
    expect(parseMusicalKey("")).toBeNull();
  });

  it("maps major keys to the outer ring and minor keys to their relative major's inner ring", () => {
    expect(circleOfFifthsPosition({ tonic: "C", scale: "major" })).toEqual({
      index: 0,
      ring: "outer",
    });
    expect(circleOfFifthsPosition({ tonic: "F♯", scale: "major" })).toEqual({
      index: 6,
      ring: "outer",
    });
    expect(circleOfFifthsPosition({ tonic: "A", scale: "minor" })).toEqual({
      index: 0,
      ring: "inner",
    });
    expect(circleOfFifthsPosition({ tonic: "F♯", scale: "minor" })).toEqual({
      index: 3,
      ring: "inner",
    });
    expect(
      circleOfFifthsPosition({ tonic: "H", scale: "major" } as never)
    ).toBeNull();
  });
});
