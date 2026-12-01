import { beforeEach, describe, expect, test } from "bun:test";

import {
  ANALYSIS_LOUDNESS,
  ANALYSIS_PEAKS,
  ANALYSIS_SPECTRUM,
  AnalysisSession,
} from "./analysis";
import { loadDsp } from "./host/bun";
import { DspError, type Dsp } from "./runtime";
import spectrumReference from "./spectrum-reference.fixture.json";

const RATE = 48_000;

let dsp: Dsp;

beforeEach(async () => {
  dsp = await loadDsp();
});

function sine(
  hz: number,
  amplitude: number,
  length: number,
  offset = 0
): Float32Array {
  const signal = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    signal[i] = amplitude * Math.sin((2 * Math.PI * hz * (i + offset)) / RATE);
  }
  return signal;
}

function interleaveStereo(mono: Float32Array): Float32Array {
  const out = new Float32Array(mono.length * 2);
  for (let i = 0; i < mono.length; i++) {
    out[i * 2] = mono[i]!;
    out[i * 2 + 1] = mono[i]!;
  }
  return out;
}

function whiteNoise(length: number, amplitude: number): Float32Array {
  let seed = 0x2545f491;
  const signal = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    signal[i] = ((seed / 0x100000000) * 2 - 1) * amplitude;
  }
  return signal;
}

function expectSpectrumMatchesReference(
  dsp: Dsp,
  signal: Float32Array,
  expectedDb: readonly number[]
): void {
  const session = new AnalysisSession(dsp, RATE, 1, ANALYSIS_SPECTRUM);
  session.push(signal);
  session.finish();

  const curve = session.spectrum!;
  expect(curve.hz).toEqual(spectrumReference.hz);
  for (let b = 0; b < curve.db.length; b++) {
    expect(Math.abs(curve.db[b]! - expectedDb[b]!)).toBeLessThanOrEqual(0.1);
  }
  session.free();
}

describe("AnalysisSession", () => {
  test("computes 50 ms peak bins including trailing partial bin, and omits peaks when unflagged", () => {
    const session = new AnalysisSession(dsp, RATE, 1, ANALYSIS_PEAKS);
    session.push(sine(1000, 0.5, RATE));
    session.push(sine(1000, 0.9, 100, RATE));
    session.finish();

    expect(session.peaks).toHaveLength(21);
    for (const value of session.peaks.slice(0, 20)) {
      expect(Math.abs(value - 0.5)).toBeLessThan(0.001);
    }
    session.free();

    const unflagged = new AnalysisSession(dsp, RATE, 1, ANALYSIS_LOUDNESS);
    unflagged.push(sine(1000, 0.5, RATE));
    unflagged.finish();
    expect(unflagged.peaks).toHaveLength(0);
    unflagged.free();
  });

  test("measures LUFS, true peak, LRA, duration, and -Infinity for silence", () => {
    const session = new AnalysisSession(dsp, RATE, 2, ANALYSIS_LOUDNESS);
    session.push(interleaveStereo(sine(1000, 0.5, RATE * 2)));
    session.finish();

    expect(Math.abs(session.loudness.lufs - -6.0)).toBeLessThanOrEqual(0.1);
    expect(Math.abs(session.loudness.truePeakDb - -6.02)).toBeLessThanOrEqual(
      0.05
    );
    expect(session.loudness.lra).toBe(0);
    expect(session.frames).toBe(BigInt(RATE * 2));
    expect(session.durationMs).toBe(2000);
    session.free();

    const silent = new AnalysisSession(dsp, RATE, 1, ANALYSIS_LOUDNESS);
    silent.push(new Float32Array(RATE));
    silent.finish();
    expect(silent.loudness.lufs).toBe(-Infinity);
    expect(silent.loudness.truePeakDb).toBe(-Infinity);
    silent.free();
  });

  test("the absolute gate ignores leading silence", () => {
    const withSilence = new AnalysisSession(dsp, RATE, 2, ANALYSIS_LOUDNESS);
    withSilence.push(interleaveStereo(new Float32Array(RATE * 5)));
    withSilence.push(interleaveStereo(sine(1000, 0.5, RATE * 5)));
    withSilence.finish();

    const sineOnly = new AnalysisSession(dsp, RATE, 2, ANALYSIS_LOUDNESS);
    sineOnly.push(interleaveStereo(sine(1000, 0.5, RATE * 5)));
    sineOnly.finish();

    expect(
      Math.abs(withSilence.loudness.lufs - sineOnly.loudness.lufs)
    ).toBeLessThanOrEqual(0.2);
    withSilence.free();
    sineOnly.free();
  });

  test("oversampled true peak exceeds 0 dBTP on a 0.99-amplitude sine", () => {
    const quarterCycle = RATE / (4 * 1000);
    const session = new AnalysisSession(dsp, RATE, 2, ANALYSIS_LOUDNESS);
    session.push(interleaveStereo(sine(1000, 0.99, RATE, quarterCycle)));
    session.finish();

    expect(session.loudness.truePeakDb).toBeGreaterThan(0);
    session.free();
  });

  test("matches the reference spectrum average to 0.1 dB across sine, noise, silence, and half-silence", () => {
    const halfSilence = new Float32Array(RATE * 4);
    halfSilence.set(sine(440, 0.5, RATE), 0);

    for (const [signal, expectedDb] of [
      [sine(440, 0.5, RATE), spectrumReference.sine440Db],
      [whiteNoise(RATE * 4, 0.2), spectrumReference.noiseDb],
      [new Float32Array(RATE), spectrumReference.silenceDb],
      [halfSilence, spectrumReference.halfSilenceDb],
    ] as const) {
      expectSpectrumMatchesReference(dsp, signal, expectedDb);
    }
  });

  test("returns null spectrum before a full window or without the spectrum flag", () => {
    const withoutFlag = new AnalysisSession(dsp, RATE, 1, ANALYSIS_PEAKS);
    withoutFlag.push(sine(440, 0.5, RATE));
    withoutFlag.finish();
    expect(withoutFlag.spectrum).toBeNull();
    withoutFlag.free();

    const tooShort = new AnalysisSession(dsp, RATE, 1, ANALYSIS_SPECTRUM);
    tooShort.push(new Float32Array(1024));
    expect(tooShort.spectrum).toBeNull();
    tooShort.free();
  });

  test("validates flag bits, channel alignment on push, and idempotent free", () => {
    expect(() => new AnalysisSession(dsp, RATE, 1, 1 << 14)).toThrow(DspError);

    const session = new AnalysisSession(dsp, RATE, 2, 0);
    expect(() => session.push(new Float32Array(3))).toThrow(RangeError);
    session.free();
    expect(() => session.free()).not.toThrow();
  });

  test("frees its WASM handle if analysis_spectrum_layout throws during construction", () => {
    let freedHandle = 0;
    const originalFree = dsp.exports.analysis_free;
    const spyExports = {
      ...dsp.exports,
      analysis_free(handle: number) {
        freedHandle = handle;
        return originalFree(handle);
      },
    };
    const spyDsp = Object.assign(Object.create(Object.getPrototypeOf(dsp)), {
      exports: spyExports,
    }) as Dsp;

    expect(
      () =>
        new AnalysisSession(spyDsp, RATE, 1, ANALYSIS_SPECTRUM, {
          bands: 0,
          lowHz: 20,
          highHz: 20_000,
          fftSize: 4096,
          tiltDbPerOctave: 0,
          floorDb: -90,
        })
    ).toThrow(DspError);
    expect(freedHandle).toBeGreaterThan(0);
  });
});
