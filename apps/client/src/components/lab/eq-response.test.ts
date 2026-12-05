import { describe, expect, test } from "bun:test";
import {
  bandMagnitudeDb,
  eqResponseDb,
  type EqBandResponse,
} from "./eq-response";

const band = (patch: Partial<EqBandResponse>): EqBandResponse => ({
  kind: "off",
  hz: 1000,
  gainDb: 0,
  q: 0.9,
  ...patch,
});

describe("eq-response", () => {
  test("off bands contribute 0 dB individually and across the full rack", () => {
    const off = band({ kind: "off", gainDb: 12 });
    expect(bandMagnitudeDb(off, 100)).toBe(0);
    expect(bandMagnitudeDb(off, 10000)).toBe(0);

    const bands = Array.from({ length: 8 }, () => band({}));
    expect(eqResponseDb(bands, [20, 1000, 20000])).toEqual([0, 0, 0]);
  });

  test("peaking bands boost or cut at their center frequency and taper away", () => {
    const peak = band({ kind: "peaking", hz: 1000, gainDb: 6, q: 1 });
    const atCentre = bandMagnitudeDb(peak, 1000);
    expect(atCentre).toBeCloseTo(6, 1);
    expect(atCentre).toBeGreaterThan(bandMagnitudeDb(peak, 500));
    expect(atCentre).toBeGreaterThan(bandMagnitudeDb(peak, 2000));

    const cut = band({ kind: "peaking", hz: 1000, gainDb: -6, q: 1 });
    expect(bandMagnitudeDb(cut, 1000)).toBeCloseTo(-6, 1);
  });

  test("low and high shelves boost their side while leaving the opposite end flat", () => {
    const low = band({ kind: "lowShelf", hz: 200, gainDb: 6, q: 0.7 });
    expect(bandMagnitudeDb(low, 20)).toBeCloseTo(6, 0);
    expect(bandMagnitudeDb(low, 20000)).toBeCloseTo(0, 0);

    const high = band({ kind: "highShelf", hz: 5000, gainDb: 6, q: 0.7 });
    expect(bandMagnitudeDb(high, 20)).toBeCloseTo(0, 0);
    expect(bandMagnitudeDb(high, 20000)).toBeCloseTo(6, 0);
  });

  test("low and high pass filters leave their passband flat and cut the stopband", () => {
    const lowPass = band({ kind: "lowPass", hz: 1000, q: 0.707 });
    expect(bandMagnitudeDb(lowPass, 100)).toBeCloseTo(0, 0);
    expect(bandMagnitudeDb(lowPass, 8000)).toBeLessThan(-20);

    const highPass = band({ kind: "highPass", hz: 1000, q: 0.707 });
    expect(bandMagnitudeDb(highPass, 8000)).toBeCloseTo(0, 0);
    expect(bandMagnitudeDb(highPass, 100)).toBeLessThan(-20);
  });

  test("eqResponseDb sums band contributions in decibels", () => {
    const bands = [
      band({ kind: "peaking", hz: 1000, gainDb: 3, q: 5 }),
      band({ kind: "peaking", hz: 1000, gainDb: 3, q: 5 }),
    ];
    const [response] = eqResponseDb(bands, [1000]);
    expect(response).toBeCloseTo(6, 1);
  });

  test("clamps zero, negative, and non-finite Hz/Q/gain so response curves never produce NaN or Infinity", () => {
    const kinds = [
      "peaking",
      "lowShelf",
      "highShelf",
      "lowPass",
      "highPass",
    ] as const;
    const degenerate = [
      { hz: 0, q: 0, gainDb: 6 },
      { hz: -100, q: -2, gainDb: 500 },
      { hz: Number.NaN, q: Number.POSITIVE_INFINITY, gainDb: Number.NaN },
    ];
    for (const kind of kinds) {
      for (const bad of degenerate) {
        const db = eqResponseDb([band({ kind, ...bad })], [20, 1000, 20000]);
        for (const value of db) {
          expect(Number.isFinite(value)).toBe(true);
        }
      }
    }
  });
});
