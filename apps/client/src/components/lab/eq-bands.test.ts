import { describe, expect, test } from "bun:test";

import {
  activeBandIndices,
  bandReadout,
  freeBandIndex,
  readoutPlacement,
} from "@/components/lab/eq-bands";
import type { EqBand } from "@/lib/dsp/lab-settings";

const band = (patch: Partial<EqBand> = {}): EqBand => ({
  kind: "peaking",
  hz: 1000,
  gainDb: 0,
  q: 0.9,
  ...patch,
});

describe("eq-bands", () => {
  test("lists active band slots and returns first free slot or null when full", () => {
    const bands = [
      band(),
      band({ kind: "off" }),
      band(),
      band({ kind: "off" }),
    ];
    expect(activeBandIndices(bands)).toEqual([0, 2]);
    expect(freeBandIndex(bands)).toBe(1);
    expect(freeBandIndex([band(), band()])).toBeNull();
  });

  test("shows gain for peaking bands and omits gain for pass filters", () => {
    expect(bandReadout(band({ hz: 120, gainDb: -3 }))).toBe(
      "120 Hz · −3.0 dB · Q 0.9"
    );
    expect(bandReadout(band({ kind: "highPass", hz: 2500 }))).toBe(
      "2.5 kHz · Q 0.9"
    );
  });

  test("positions readout away from the handle and inside the drawing edges", () => {
    expect(readoutPlacement({ x: 0.5, y: 0.2 }).vertical).toBe("below");
    expect(readoutPlacement({ x: 0.5, y: 0.8 }).vertical).toBe("above");
    expect(readoutPlacement({ x: 0.05, y: 0.5 }).horizontal).toBe("start");
    expect(readoutPlacement({ x: 0.95, y: 0.5 }).horizontal).toBe("end");
    expect(readoutPlacement({ x: 0.5, y: 0.5 }).horizontal).toBe("center");
  });
});
