import { describe, expect, test } from "bun:test";
import { SPECTRUM_LAYOUT, spectrumBandCentres } from "./spectrum";
import { MATCH_EQ_BANDS, MATCH_EQ_MAX_DB, matchEqGains } from "./match-eq";

const centres = spectrumBandCentres(SPECTRUM_LAYOUT);
const flat = (db: number) => ({ hz: centres, db: centres.map(() => db) });

describe("matchEqGains", () => {
  test("returns zero gain per ISO band for identical curves and uniform level offsets", () => {
    for (const [ref, mine] of [
      [flat(-18), flat(-18)],
      [flat(0), flat(-40)],
    ] as const) {
      const gains = matchEqGains(ref, mine);
      expect(gains).toHaveLength(MATCH_EQ_BANDS.length);
      for (const gain of gains) expect(gain).toBeCloseTo(0, 5);
    }
  });

  test("preserves a shelf's shape after the mean is removed", () => {
    const shelfHz = 2000;
    const reference = {
      hz: centres,
      db: centres.map((hz) => (hz >= shelfHz ? -14 : -20)),
    };
    const gains = matchEqGains(reference, flat(-20));

    const above = MATCH_EQ_BANDS.map((hz, i) =>
      hz >= shelfHz ? gains[i]! : null
    ).filter((v): v is number => v !== null);
    const below = MATCH_EQ_BANDS.map((hz, i) =>
      hz < shelfHz ? gains[i]! : null
    ).filter((v): v is number => v !== null);
    const meanAbove = above.reduce((a, b) => a + b, 0) / above.length;
    const meanBelow = below.reduce((a, b) => a + b, 0) / below.length;

    expect(meanAbove - meanBelow).toBeCloseTo(6, 0);
    const overallMean = gains.reduce((a, b) => a + b, 0) / gains.length;
    expect(overallMean).toBeCloseTo(0, 1);
  });

  test("clamps a shape whose mean-removed gains exceed ±MATCH_EQ_MAX_DB", () => {
    const shelfHz = 2000;
    const reference = {
      hz: centres,
      db: centres.map((hz) => (hz >= shelfHz ? 0 : 60)),
    };
    const gains = matchEqGains(reference, flat(0));

    for (const gain of gains) {
      expect(gain).toBeLessThanOrEqual(MATCH_EQ_MAX_DB);
      expect(gain).toBeGreaterThanOrEqual(-MATCH_EQ_MAX_DB);
    }
    expect(Math.max(...gains)).toBeCloseTo(MATCH_EQ_MAX_DB, 5);
    expect(Math.min(...gains)).toBeCloseTo(-MATCH_EQ_MAX_DB, 5);
  });

  test("rejects mismatched curve lengths and non-finite dB values", () => {
    expect(() => matchEqGains({ hz: [100], db: [-20] }, flat(-20))).toThrow(
      RangeError
    );
    expect(() =>
      matchEqGains(flat(-20), { hz: centres, db: centres.slice(0, 10) })
    ).toThrow(RangeError);
    const withNaN = flat(-20);
    withNaN.db[0] = Number.NaN;
    expect(() => matchEqGains(withNaN, flat(-20))).toThrow(RangeError);
  });
});
