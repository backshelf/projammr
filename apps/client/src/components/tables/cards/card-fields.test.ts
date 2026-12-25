import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";

import { cardFieldsFrom } from "./card-fields";
import type { PeekRow } from "../PeekPanel";

const row: PeekRow = {
  id: 1,
  title: "Track",
  fields: [
    { id: "bpm", label: "BPM", value: 128 },
    { id: "key", label: "Key", value: "" },
    { id: "isrc", label: "ISRC", value: null },
    { id: "version", label: "Version", value: false },
    { id: "collections", label: "Collections", value: "Singles" },
    { id: "id", label: "ID", value: 1 },
  ],
};

describe("cardFieldsFrom", () => {
  it("picks up to three non-empty fields in requested id order, skipping blanks and unknown ids", () => {
    expect(
      cardFieldsFrom(row, [
        "daw",
        "key",
        "isrc",
        "version",
        "collections",
        "bpm",
        "id",
      ])
    ).toEqual([
      { id: "collections", label: "Collections", value: "Singles" },
      { id: "bpm", label: "BPM", value: 128 },
      { id: "id", label: "ID", value: 1 },
    ]);
    expect(
      cardFieldsFrom(row, ["collections", "bpm", "id", "extra"])
    ).toHaveLength(3);
    expect(cardFieldsFrom(row, undefined)).toEqual([]);
  });

  describe("duplicate field ids", () => {
    let error: ReturnType<typeof spyOn<Console, "error">>;
    beforeEach(() => {
      error = spyOn(console, "error").mockImplementation(() => {});
    });
    afterEach(() => {
      error.mockRestore();
    });

    it("keeps the first field and logs the collision", () => {
      const duplicated: PeekRow = {
        id: 7,
        title: "Track",
        fields: [
          { id: "bpm", label: "BPM", value: 128 },
          { id: "bpm", label: "Tempo", value: 90 },
        ],
      };
      expect(cardFieldsFrom(duplicated, ["bpm"])).toEqual([
        { id: "bpm", label: "BPM", value: 128 },
      ]);
      expect(error).toHaveBeenCalledTimes(1);
    });
  });
});
