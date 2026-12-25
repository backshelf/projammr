import { describe, expect, it } from "bun:test";
import { parseTimecode } from "./timecode";

describe("parseTimecode", () => {
  it("reads minutes, hours and bare seconds", () => {
    expect(parseTimecode(" 1:16 ")).toBe(76);
    expect(parseTimecode("1:02:03")).toBe(3723);
    expect(parseTimecode("90")).toBe(90);
  });

  it("refuses anything else", () => {
    for (const text of ["", "1:", "1:75", "one", "1:2:3:4", "-5"]) {
      expect(parseTimecode(text)).toBeNull();
    }
  });
});
