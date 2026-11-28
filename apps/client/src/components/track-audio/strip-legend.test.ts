import { describe, expect, it } from "bun:test";
import { DEFAULT_VISUALS } from "@/lib/policies/visuals";
import { DEFAULT_STRIP_IDS, knownStrips, toggleStrip } from "./strip-legend";

describe("strip-legend", () => {
  it("drops retired strip ids and falls back to defaults when every stored id is retired", () => {
    expect(knownStrips(["change"])).toEqual(["change"]);
    expect(knownStrips(["loudness", "reverb"])).toEqual(["loudness"]);
    expect(knownStrips(["sections", "pitch"])).toEqual([...DEFAULT_STRIP_IDS]);
  });

  it("preserves an explicit empty list rather than re-enabling strips", () => {
    expect(knownStrips([])).toEqual([]);
    expect(knownStrips(DEFAULT_VISUALS.strips)).toEqual([...DEFAULT_STRIP_IDS]);
  });

  it("toggles strip membership without mutating other selections", () => {
    expect(toggleStrip(["loudness"], "change")).toEqual(["loudness", "change"]);
    expect(toggleStrip(["loudness", "change"], "loudness")).toEqual(["change"]);
  });
});
