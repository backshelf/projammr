import { describe, expect, it } from "bun:test";
import { detectedKeyFields, tempoField } from "./adopt-detected";

describe("adopt-detected", () => {
  it("splits a detected key into the track's rootNote and scale, and rejects one with no mode", () => {
    expect(detectedKeyFields("F♯ minor")).toEqual({
      rootNote: "F♯",
      scale: "minor",
    });
    expect(detectedKeyFields("F♯")).toBeNull();
  });

  it("writes a measured tempo to the three decimals the server takes", () => {
    expect(tempoField(128.4)).toEqual({ tempo: "128.4" });
    expect(tempoField(123.19999694824219)).toEqual({ tempo: "123.2" });
  });
});
