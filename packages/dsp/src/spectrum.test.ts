import { describe, expect, test } from "bun:test";
import {
  SPECTRUM_LAYOUT,
  SPECTRUM_WINDOW_FALLBACK,
  spectrumBandCentres,
  spectrumEnvelope,
  spectrumWindow,
} from "./spectrum";

describe("spectrum helpers", () => {
  test("spectrumBandCentres produces log-spaced centres from lowHz to highHz", () => {
    const centres = spectrumBandCentres(SPECTRUM_LAYOUT);

    expect(centres).toHaveLength(SPECTRUM_LAYOUT.bands);
    expect(centres[0]).toBe(SPECTRUM_LAYOUT.lowHz);
    expect(centres[centres.length - 1]).toBe(SPECTRUM_LAYOUT.highHz);
    const ratio = centres[1]! / centres[0]!;
    for (let b = 1; b < centres.length; b++) {
      expect(centres[b]!).toBeGreaterThan(centres[b - 1]!);
      if (b >= 2) expect(centres[b]! / centres[b - 1]!).toBeCloseTo(ratio, 1);
    }
  });

  test("spectrumWindow rounds ceiling up to a multiple of 6 with headroom and handles empty fallback", () => {
    expect(spectrumWindow([[-40, -31.2, -50]])).toEqual([-78, -30]);
    expect(spectrumWindow([[-30]])).toEqual([-72, -24]);
    expect(spectrumWindow([])).toEqual(SPECTRUM_WINDOW_FALLBACK);
    expect(spectrumWindow([], [-90, -30])).toEqual([-90, -30]);
  });

  test("spectrumEnvelope averages in the power domain, tracks min/max, and skips mismatched curves", () => {
    expect(spectrumEnvelope([])).toBeNull();

    const powerMean = spectrumEnvelope([
      { hz: [1000], db: [0] },
      { hz: [1000], db: [-20] },
    ])!;
    expect(powerMean.mean).toEqual([-3]);

    const bounds = spectrumEnvelope([
      { hz: [100, 1000], db: [-40, -10] },
      { hz: [100, 1000], db: [-30, -25] },
      { hz: [100, 1000], db: [-35, -18] },
    ])!;
    expect(bounds.hz).toEqual([100, 1000]);
    expect(bounds.min).toEqual([-40, -25]);
    expect(bounds.max).toEqual([-30, -10]);

    const skipped = spectrumEnvelope([
      { hz: [1000], db: [0] },
      { hz: [500, 1000], db: [-60, -60] },
    ])!;
    expect(skipped.mean).toEqual([0]);
    expect(skipped.min).toEqual([0]);

    // Returns null when no curve matches head.hz.length or head.hz is empty.
    expect(spectrumEnvelope([{ hz: [100, 1000], db: [-20] }])).toBeNull();
    expect(spectrumEnvelope([{ hz: [], db: [] }])).toBeNull();
  });

  test("spectrumBandCentres rejects invalid band counts or non-finite bounds", () => {
    expect(() => spectrumBandCentres({ ...SPECTRUM_LAYOUT, bands: 1 })).toThrow(
      RangeError
    );
    expect(() =>
      spectrumBandCentres({ ...SPECTRUM_LAYOUT, lowHz: Number.NaN })
    ).toThrow(RangeError);
    expect(() =>
      spectrumBandCentres({
        ...SPECTRUM_LAYOUT,
        highHz: Number.POSITIVE_INFINITY,
      })
    ).toThrow(RangeError);
    expect(() =>
      spectrumBandCentres({ ...SPECTRUM_LAYOUT, lowHz: 1000, highHz: 500 })
    ).toThrow(RangeError);
  });
});
