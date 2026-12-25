import { describe, expect, it } from "bun:test";
import { barCountFor, peakCeiling, toBars } from "./waveform-bars";

describe("waveform-bars", () => {
  it("barCountFor scales with width and pitch while clamping to 24..160", () => {
    expect(barCountFor(316)).toBe(79);
    expect(barCountFor(0)).toBe(24);
    expect(barCountFor(1000)).toBe(160);
    expect(barCountFor(316, 2)).toBe(158);
    expect(barCountFor(316, 6)).toBe(52);
  });

  it("toBars and peakCeiling normalize quiet signals, avoid zero-division, and keep A/B levels proportional", () => {
    expect(toBars([0.1, 0.2], 2)).toEqual([0.5, 1]);
    expect(toBars([0, 0, 0], 3)).toEqual([0, 0, 0]);
    expect(peakCeiling([0, 0, 0])).toBe(1);
    expect(peakCeiling([], [])).toBe(1);

    const loud = [0.2, 0.8, 0.4, 0.8];
    const quiet = loud.map((peak) => peak * 10 ** (-6 / 20));
    const scale = peakCeiling(loud, quiet);
    const loudBars = toBars(loud, 4, scale);
    const quietBars = toBars(quiet, 4, scale);
    expect(Math.max(...loudBars)).toBeCloseTo(1, 2);
    expect(Math.max(...quietBars)).toBeCloseTo(0.5, 2);
    quietBars.forEach((bar, i) =>
      expect(bar / loudBars[i]!).toBeCloseTo(0.5, 2)
    );
  });
});
