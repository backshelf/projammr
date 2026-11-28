import { describe, expect, it } from "bun:test";

import { gridToTsv, tsvToGrid } from "./tsv";

describe("TSV clipboard encoding", () => {
  it("serialises primitives, nulls, and lists with tabs and newlines", () => {
    expect(
      gridToTsv([
        ["a", 2.5, null, undefined],
        [["Ana", "Ben"], "d"],
      ])
    ).toBe("a\t2.5\t\t\nAna, Ben\td");
  });

  it("quotes tabs, newlines, and inner quotes on export and unquotes them on import", () => {
    expect(gridToTsv([["a\tb", "a\nb", 'say "hi"']])).toBe(
      '"a\tb"\t"a\nb"\t"say ""hi"""'
    );
    expect(tsvToGrid('"a\tb"\t"a\nb"\t"say ""hi"""')).toEqual([
      ["a\tb", "a\nb", 'say "hi"'],
    ]);
  });

  it("handles CRLF line breaks, preserves empty fields, and round-trips awkward values", () => {
    expect(tsvToGrid("a\tb\r\n\t\tx")).toEqual([
      ["a", "b"],
      ["", "", "x"],
    ]);

    const grid = [
      ["plain", "with\ttab", ""],
      ['with "quote"', "with\nnewline", "42"],
    ];
    expect(tsvToGrid(gridToTsv(grid))).toEqual(grid);
  });
});
