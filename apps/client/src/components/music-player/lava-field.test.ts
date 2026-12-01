import { describe, expect, it } from "bun:test";
import {
  fadeBlobs,
  restingBlobs,
  stepBlobs,
} from "@/components/music-player/lava-field";
import {
  decodeBandEnvelope,
  encodeBandEnvelope,
  sampleBandEnvelope,
} from "@workspace/dsp/band-envelope";

const FRAME = 16;

function run(
  blobs: ReturnType<typeof restingBlobs>,
  levels: number[],
  frames: number,
  from = 0
) {
  const arr = new Float32Array(levels);
  for (let i = 0; i < frames; i++) {
    stepBlobs(blobs, arr, (from + i) * FRAME, FRAME);
  }
  return from + frames;
}

describe("lava-field", () => {
  it("tracks per-band transients with headroom inside sustained loud sections", () => {
    const blobs = restingBlobs();
    const loud = 0.8;
    let t = run(blobs, [loud, 0, 0, 0, 0], 600);
    const held = blobs[0]!.env;
    expect(held).toBeGreaterThan(0.4);
    expect(held).toBeLessThan(0.65);
    expect(blobs[4]!.env).toBeLessThan(held);

    // A 6 dB transient lift above the sustained section still punches through and decays back.
    t = run(blobs, [loud + 6 / 90, 0, 0, 0, 0], 4, t);
    expect(blobs[0]!.env - held).toBeGreaterThan(0.2);

    run(blobs, [loud, 0, 0, 0, 0], 60, t);
    expect(blobs[0]!.env).toBeLessThan(held + 0.05);
  });

  it("evolves and fades at the same physical speed at 120 Hz and 60 Hz", () => {
    const b60 = restingBlobs();
    const b120 = restingBlobs();
    const hot = new Float32Array([0.85, 0.2, 0.2, 0.2, 0.2]);

    for (let i = 0; i < 20; i++) stepBlobs(b60, hot, i * 16, 16);
    for (let i = 0; i < 40; i++) stepBlobs(b120, hot, i * 8, 8);
    expect(Math.abs(b120[0]!.env - b60[0]!.env)).toBeLessThan(0.03);
    expect(Math.abs(b120[0]!.slow - b60[0]!.slow)).toBeLessThan(0.02);

    for (let i = 0; i < 30; i++) fadeBlobs(b60, (100 + i) * 16, 16);
    for (let i = 0; i < 60; i++) fadeBlobs(b120, (100 + i) * 8, 8);
    expect(b120[0]!.env).toBeCloseTo(b60[0]!.env, 3);
  });

  it("settles to zero during fadeBlobs so the animation loop can stop", () => {
    const blobs = restingBlobs();
    const t = run(blobs, [1, 1, 1, 1, 1], 30);

    expect(fadeBlobs(blobs, (t + 1) * FRAME, FRAME)).toBe(false);

    let settled = false;
    let frames = 0;
    while (!settled && frames < 1000) {
      settled = fadeBlobs(blobs, (t + 2 + frames) * FRAME, FRAME);
      frames++;
    }
    expect(settled).toBe(true);
    expect(frames).toBeGreaterThan(60);
    expect(frames).toBeLessThan(300);
    expect(blobs.every((b) => b.env === 0)).toBe(true);
    expect(blobs[0]!.r).toBeCloseTo(blobs[0]!.rest);
  });

  it("drives per-band blob motion from a decoded pre-computed BandEnvelope", () => {
    const packed = new Uint8Array(20 * 5);
    for (let f = 0; f < 20; f++) {
      packed[f * 5] = 220; // strong sub band
      packed[f * 5 + 4] = 10; // quiet treble band
    }
    const decoded = decodeBandEnvelope(encodeBandEnvelope(packed))!;
    const blobs = restingBlobs();
    const levels = new Float32Array(5);

    for (let i = 0; i < 20; i++) {
      expect(sampleBandEnvelope(decoded, i * 0.04, levels)).toBe(true);
      stepBlobs(blobs, levels, i * 40, 40);
    }
    expect(blobs[0]!.env).toBeGreaterThan(0.4);
    expect(blobs[0]!.env).toBeGreaterThan(blobs[4]!.env + 0.3);
  });
});
