import { describe, expect, test } from "bun:test";
import {
  BAND_ENVELOPE_BANDS,
  BAND_ENVELOPE_HOP_MS,
  bandEnvelopeToDitherBands,
  decodeBandEnvelope,
  encodeBandEnvelope,
  sampleBandEnvelope,
} from "./band-envelope";

describe("band-envelope helpers", () => {
  test("round-trips packed bytes through base64 encode and decode", () => {
    const raw = new Uint8Array([0, 64, 128, 192, 255, 255, 192, 128, 64, 0]);
    const encoded = encodeBandEnvelope(raw);
    expect(encoded.hopMs).toBe(BAND_ENVELOPE_HOP_MS);
    expect(encoded.bands).toBe(BAND_ENVELOPE_BANDS);

    const decoded = decodeBandEnvelope(encoded);
    expect(decoded).not.toBeNull();
    expect(decoded!.frames).toBe(2);
    expect(Array.from(decoded!.bytes)).toEqual(Array.from(raw));
  });

  test("linearly interpolates between adjacent 50 ms frames and clamps edges", () => {
    const raw = new Uint8Array([0, 0, 100, 200, 255, 255, 100, 200, 100, 0]);
    const decoded = decodeBandEnvelope(encodeBandEnvelope(raw))!;
    const out = new Float32Array(5);

    expect(sampleBandEnvelope(decoded, 0.025, out)).toBe(true);
    expect(out[0]).toBeCloseTo(0.5, 2);
    expect(out[1]).toBeCloseTo(50 / 255, 3);
    expect(out[2]).toBeCloseTo(150 / 255, 3);
    expect(out[3]).toBeCloseTo(150 / 255, 3);
    expect(out[4]).toBeCloseTo(0.5, 2);

    // Clamps past end to the final frame.
    expect(sampleBandEnvelope(decoded, 99, out)).toBe(true);
    expect(out[0]).toBeCloseTo(1, 3);
    expect(out[4]).toBeCloseTo(0, 3);
  });

  test("maps 5 bands onto dither bass, mid, and high weights", () => {
    const subOnly = bandEnvelopeToDitherBands([1, 0, 0, 0, 0]);
    expect(subOnly.bass).toBeGreaterThan(0.6);
    expect(subOnly.high).toBe(0);

    const trebleOnly = bandEnvelopeToDitherBands([0, 0, 0, 0, 1]);
    expect(trebleOnly.high).toBeGreaterThan(0.4);
    expect(trebleOnly.bass).toBe(0);
  });

  test("rejects malformed, invalid-base64, or empty envelopes", () => {
    expect(decodeBandEnvelope(null)).toBeNull();
    expect(
      decodeBandEnvelope({ hopMs: 0, bands: 5, data: "AAAAAA==" })
    ).toBeNull();
    expect(decodeBandEnvelope({ hopMs: 50, bands: 5, data: "" })).toBeNull();
    // Invalid base64 must be rejected identically in Node/Bun and browsers.
    expect(
      decodeBandEnvelope({ hopMs: 50, bands: 5, data: "!!!not-base64!!!" })
    ).toBeNull();
    expect(
      decodeBandEnvelope({ hopMs: 50, bands: 5, data: "AAAAAAA" })
    ).toBeNull();
    expect(
      decodeBandEnvelope({ hopMs: 50, bands: 5, data: "AA==AA==" })
    ).toBeNull();
  });
});
