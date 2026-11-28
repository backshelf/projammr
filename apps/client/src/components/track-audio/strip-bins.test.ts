import { describe, expect, it } from "bun:test";
import { resampleMean } from "./strip-bins";

describe("resampleMean", () => {
  it("averages buckets while ignoring null seconds rather than treating them as zero", () => {
    expect(resampleMean([0, 2, 4, 6], 2)).toEqual([1, 5]);
    expect(resampleMean([0, null, 4, 6], 2)).toEqual([0, 5]);
  });

  it("preserves all-null buckets and returns empty for empty input", () => {
    expect(resampleMean([null, null], 2)).toEqual([null, null]);
    expect(resampleMean([], 4)).toEqual([]);
  });
});
