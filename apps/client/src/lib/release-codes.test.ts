import { describe, expect, it } from "bun:test";

import { isReleaseCode, releaseCodeWarning } from "./release-codes";

describe("releaseCodeWarning", () => {
  it("accepts a code with or without its separators, in either case", () => {
    for (const isrc of ["US-ABC-12-34567", "USABC1234567", "gb-a1b-99-00001"]) {
      expect(releaseCodeWarning("isrc", isrc)).toBeNull();
    }
    for (const iswc of ["T-034.524.680-1", "T0345246801"]) {
      expect(releaseCodeWarning("iswc", iswc)).toBeNull();
    }
    for (const upc of ["036000291452", "4006381333931"]) {
      expect(releaseCodeWarning("upc", upc)).toBeNull();
    }
  });

  it("says what the code should look like when it is something else", () => {
    expect(releaseCodeWarning("isrc", "nonsense")).toContain("12 characters");
    expect(releaseCodeWarning("iswc", "T-1")).toContain("10 digits");
    expect(releaseCodeWarning("upc", "12345")).toContain("12 digits");
  });

  it("points at the check digit when only that is wrong", () => {
    expect(releaseCodeWarning("iswc", "T-034.524.680-2")).toContain("typo");
    expect(releaseCodeWarning("upc", "036000291453")).toContain("typo");
  });

  it("has nothing to say about a blank, which is still not a code", () => {
    for (const blank of [null, undefined, "", "  "]) {
      expect(releaseCodeWarning("isrc", blank)).toBeNull();
      expect(isReleaseCode("isrc", blank)).toBe(false);
    }
  });
});
