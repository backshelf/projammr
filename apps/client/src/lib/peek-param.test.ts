import { describe, expect, it } from "bun:test";

import { parsePeek, resolvePeek, stepPeek } from "./peek-param";

const rows = [{ id: 4 }, { id: 9 }, { id: 12 }];

describe("parsePeek", () => {
  it("accepts positive integer ids and rejects blank or malformed values", () => {
    expect(parsePeek("12")).toBe(12);
    for (const bad of [null, "", "   ", "abc", "0", "-3", "1.5"]) {
      expect(parsePeek(bad)).toBeNull();
    }
  });
});

describe("resolvePeek", () => {
  it("finds the open row and stays closed for an absent or off-page stale id", () => {
    expect(resolvePeek(rows, 9)).toEqual({
      row: { id: 9 },
      index: 1,
      total: 3,
    });
    // A page change can leave a stale id in the URL; showing a neighbouring
    // row instead would open something the user never clicked.
    expect(resolvePeek(rows, 99)).toEqual({
      row: null,
      index: -1,
      total: 3,
    });
  });
});

describe("stepPeek", () => {
  it("steps to neighbours and stops at page bounds or when closed", () => {
    expect(stepPeek(rows, 1, -1, { hasMore: false })).toBe(4);
    expect(stepPeek(rows, 1, 1, { hasMore: false })).toBe(12);
    expect(stepPeek(rows, 0, -1, { hasMore: true })).toBeNull();
    expect(stepPeek(rows, 2, 1, { hasMore: false })).toBeNull();
    expect(stepPeek(rows, -1, 1, { hasMore: true })).toBeNull();
  });

  it("signals a load when stepping past the end of a page with more rows available", () => {
    expect(stepPeek(rows, 2, 1, { hasMore: true })).toBe("load");
  });
});
