import { describe, expect, it } from "bun:test";
import {
  formatLufs,
  formatSignedDecimal,
  formatTruePeakValue,
  loudnessMeasuredLabel,
} from "./loudness";

describe("loudness formatting", () => {
  it("formats signed decimals, LUFS, and true peak with typographic minus and unsigned zero", () => {
    expect(formatSignedDecimal(-12.34)).toBe("−12.3");
    expect(formatSignedDecimal(1.26)).toBe("+1.3");
    expect(formatSignedDecimal(0.04)).toBe("0.0");
    expect(formatSignedDecimal(-0.04)).toBe("0.0");
    expect(formatLufs(-12.3)).toBe("−12.3");
    expect(formatLufs(0.5)).toBe("0.5");
    expect(formatTruePeakValue(1.2)).toBe("+1.2 dB");
    expect(formatTruePeakValue(-3.04)).toBe("−3.0 dB");
  });

  it("formats measured counts for complete and in-progress collections", () => {
    expect(loudnessMeasuredLabel(1, 1)).toBe("1 measured");
    expect(loudnessMeasuredLabel(3, 3)).toBe("3 measured");
    expect(loudnessMeasuredLabel(1, 3)).toBe("1 of 3 measured");
  });
});
