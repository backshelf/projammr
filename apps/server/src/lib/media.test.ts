import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "bun:test";
import {
  ANALYSIS_LOUDNESS,
  ANALYSIS_PEAKS,
  ANALYSIS_SPECTRUM,
  AnalysisSession,
} from "@workspace/dsp/analysis";
import {
  restoreInstancePolicy,
  stubInstancePolicy,
} from "../test/instance-policy.js";
import { makeStallingInput, writeTone } from "../test/media.js";
import { mediaQueue } from "./jobs.js";
import {
  AUDIO_SIGNATURE_BYTES,
  buildConvertArgs,
  buildDecodeArgs,
  convertAudio,
  decodeInto,
  DECODE_CHANNELS,
  ffmpegStderr,
  DECODE_SAMPLE_RATE,
  getDsp,
  hasAudioSignature,
  maxMediaSeconds,
  MediaLimitError,
  MediaTimeoutError,
  mediaDeadlineMs,
  probeMediaSeconds,
} from "./media.js";

let dir: string;
let wav: string;

/** A fresh session with every flag `decodeInto` is fed under in the funnel. */
async function newSession(): Promise<AnalysisSession> {
  const dsp = await getDsp();
  return new AnalysisSession(
    dsp,
    DECODE_SAMPLE_RATE,
    DECODE_CHANNELS,
    ANALYSIS_PEAKS | ANALYSIS_LOUDNESS | ANALYSIS_SPECTRUM
  );
}

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "media-test-"));
  wav = join(dir, "tone.wav");
  await writeTone(wav);
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("hasAudioSignature", () => {
  const head = (...parts: (string | number[])[]) =>
    new Uint8Array(
      parts.flatMap((p) =>
        typeof p === "string" ? [...p].map((ch) => ch.charCodeAt(0)) : p
      )
    );

  it("recognises every accepted container and refuses images, non-audio RIFF, or truncated headers", () => {
    expect(hasAudioSignature(head("RIFF", [0, 0, 0, 0], "WAVE"))).toBe(true);
    expect(hasAudioSignature(head("RF64", [0, 0, 0, 0], "WAVE"))).toBe(true);
    expect(hasAudioSignature(head("FORM", [0, 0, 0, 0], "AIFC"))).toBe(true);
    expect(hasAudioSignature(head("fLaC"))).toBe(true);
    expect(hasAudioSignature(head("OggS"))).toBe(true);
    expect(hasAudioSignature(head([0, 0, 0, 0x20], "ftypM4A "))).toBe(true);
    expect(hasAudioSignature(head("ID3", [4, 0]))).toBe(true);

    expect(hasAudioSignature(head([0xff, 0xd8, 0xff, 0xe0]))).toBe(false);
    expect(hasAudioSignature(head([0x89], "PNG"))).toBe(false);
    expect(hasAudioSignature(head("RIFF", [0, 0, 0, 0], "WEBP"))).toBe(false);
    expect(hasAudioSignature(head("FORM", [0, 0, 0, 0], "ILBM"))).toBe(false);
    expect(hasAudioSignature(head("RIFF"))).toBe(false);
    expect(hasAudioSignature(head())).toBe(false);
  });

  it("rejects a binary whose first two bytes happen to match the MPEG sync word", () => {
    // A real frame's header at offset 0 declares where the next one starts;
    // random bytes after a lucky sync essentially never land on another
    // valid header at that exact offset.
    const random = new Uint8Array(AUDIO_SIGNATURE_BYTES);
    random[0] = 0xff;
    random[1] = 0xfb; // MPEG-1 Layer III sync, same as a real mp3's
    for (let i = 2; i < random.length; i++) random[i] = (i * 2654435761) & 0xff;
    expect(hasAudioSignature(random)).toBe(false);
  });

  it("accepts a real MP3 whose second frame header confirms the first", async () => {
    const bare = join(dir, "bare.mp3");
    await writeTone(bare, { seconds: 1, format: "mp3", id3: false });

    const bytes = await Bun.file(bare).slice(0, AUDIO_SIGNATURE_BYTES).bytes();
    // Confirms the fixture actually reaches the branch under test rather
    // than being caught by the ID3 tag ffmpeg writes by default.
    expect(String.fromCharCode(...bytes.subarray(0, 3))).not.toBe("ID3");
    expect(bytes[0]).toBe(0xff);
    expect(hasAudioSignature(bytes)).toBe(true);
  });
});

describe("ffmpegStderr", () => {
  it("reads a duration banner split across chunks and caps retained stderr at 16 KiB", () => {
    const stderr = ffmpegStderr();
    stderr.push("Input #0, wav, from 'tone.wav':\n  Duration: 00:0");
    expect(stderr.durationMs()).toBeNull();
    stderr.push("3:29.71, start: 0.000000, bitrate: 1411 kb/s\n");
    expect(stderr.durationMs()).toBe((3 * 60 + 29) * 1000 + 710);

    for (let i = 0; i < 40; i++) {
      stderr.push("x".repeat(1024));
    }
    stderr.push("final-error-line");
    expect(stderr.durationMs()).toBe((3 * 60 + 29) * 1000 + 710);
    expect(stderr.text().length).toBeLessThanOrEqual(16 * 1024);
    expect(stderr.text().endsWith("final-error-line")).toBe(true);
  });
});

describe("decodeInto", () => {
  let longTone: string;

  beforeAll(async () => {
    // Long enough that analysing it takes over a second, so the abort test
    // kills a decode that is genuinely still running and the progress test
    // sees more than one report.
    longTone = join(dir, "long.wav");
    await writeTone(longTone, { seconds: 200 });
  });

  it("decodes a real file to the expected frame count", async () => {
    const twoSeconds = join(dir, "two-seconds.wav");
    await writeTone(twoSeconds, { seconds: 2 });

    const session = await newSession();
    try {
      const frames = await decodeInto(twoSeconds, session);
      expect(frames).not.toBeNull();
      expect(frames!).toBeCloseTo(2 * DECODE_SAMPLE_RATE, -2);
      expect(session.durationMs).toBeCloseTo(2000, -2);
    } finally {
      session.free();
    }
  });

  it("reports progress that rises and stays below 1", async () => {
    const session = await newSession();
    const fractions: number[] = [];
    try {
      // No `durationSeconds` hint, on purpose: this is the unknown-duration
      // path, so `decodeInto` pays for a real probe spawn before the real
      // decode spawn it's timing progress against. `cpuDutyCycle` paces the
      // decode past two `PROGRESS_INTERVAL_MS` ticks even on fast CPUs.
      await decodeInto(longTone, session, {
        cpuDutyCycle: 0.25,
        onProgress: (fraction) => {
          fractions.push(fraction);
        },
      });
    } finally {
      session.free();
    }

    expect(fractions.length).toBeGreaterThan(1);
    for (let i = 1; i < fractions.length; i++) {
      expect(fractions[i]!).toBeGreaterThanOrEqual(fractions[i - 1]!);
    }
    expect(fractions.every((fraction) => fraction < 1)).toBe(true);
  }, 15_000);

  it("returns null for a file that is not audio rather than throwing", async () => {
    const path = join(dir, "decode-notes.wav");
    await writeFile(path, "this is not a wav file");

    const session = await newSession();
    try {
      expect(await decodeInto(path, session)).toBeNull();
    } finally {
      session.free();
    }
  });

  it("kills the child and rejects with AbortError when aborted mid-decode", async () => {
    const session = await newSession();
    const controller = new AbortController();
    let onFirstChunk = () => {};
    const decodingStarted = new Promise<void>((resolve) => {
      onFirstChunk = resolve;
    });

    try {
      const decoding = decodeInto(longTone, session, {
        signal: controller.signal,
        onProgress: onFirstChunk,
      });
      await decodingStarted;

      controller.abort();
      await expect(decoding).rejects.toThrow(
        expect.objectContaining({ name: "AbortError" })
      );
    } finally {
      session.free();
    }
  });

  it("rejects with MediaTimeoutError (not AbortError) when the decode deadline expires", async () => {
    const session = await newSession();
    try {
      await expect(
        decodeInto(longTone, session, {
          durationSeconds: 200,
          deadlineMs: 25,
        })
      ).rejects.toBeInstanceOf(MediaTimeoutError);
    } finally {
      session.free();
    }
  });
});

describe("mediaDeadlineMs", () => {
  it("scales with duration and caps at the instance's longest input", () => {
    expect(maxMediaSeconds()).toBe(6 * 60 * 60);
    expect(mediaDeadlineMs(0)).toBe(60_000);
    expect(mediaDeadlineMs(600)).toBe(60_000 + 60_000);
    expect(mediaDeadlineMs(maxMediaSeconds())).toBe(
      mediaDeadlineMs(maxMediaSeconds() * 10)
    );

    stubInstancePolicy({ limits: { longestAudioHours: 1 } });
    try {
      expect(maxMediaSeconds()).toBe(3600);
      expect(mediaDeadlineMs(7200)).toBe(60_000 + 360_000);
    } finally {
      restoreInstancePolicy();
    }
  });
});

describe("the instance's longest input", () => {
  afterEach(() => {
    restoreInstancePolicy();
  });

  it("refuses a probe over the limit in force as media_too_long", async () => {
    // The fixture tone is half a second long; a quarter-second limit refuses it.
    stubInstancePolicy({ limits: { longestAudioHours: 0.25 / 3600 } });

    await expect(probeMediaSeconds(wav)).rejects.toMatchObject({
      code: "media_too_long",
    });
  });
});

describe("deadlines", () => {
  // Every fixture is tracked and closed on every exit path — a leftover
  // fifo or named pipe server would otherwise linger past the test.
  const closers: (() => Promise<void>)[] = [];
  afterEach(async () => {
    await Promise.all(closers.splice(0).map((close) => close()));
  });

  // Comfortably above the 200ms deadline under test, so a genuine regression
  // (no deadline at all) times out and fails the suite here instead of
  // hanging the whole run.
  const STALL_TEST_TIMEOUT_MS = 5000;

  it(
    "kills a decode child stalled reading a fifo and rejects instead of hanging",
    async () => {
      const stalled = await makeStallingInput(dir);
      closers.push(stalled.close);

      const session = await newSession();
      try {
        const decoding = decodeInto(stalled.path, session, {
          probeTimeoutMs: 200,
        });
        await expect(decoding).rejects.toBeInstanceOf(MediaLimitError);
        await expect(decoding).rejects.toMatchObject({
          code: "media_unreadable",
        });
      } finally {
        session.free();
      }
    },
    STALL_TEST_TIMEOUT_MS
  );

  it(
    "releases the queue slot once a stalled decode is killed, so the queue drains",
    async () => {
      const stalled = await makeStallingInput(dir);
      closers.push(stalled.close);

      const session = await newSession();
      mediaQueue.enqueue("stall-queue-drain", async () => {
        await decodeInto(stalled.path, session, { probeTimeoutMs: 200 }).catch(
          () => {}
        );
        session.free();
      });
      expect(mediaQueue.size).toBeGreaterThan(0);

      // Settling at all is the slot coming free: the task's own key, not the
      // rest of the queue.
      await mediaQueue.settled("stall-queue-drain");
    },
    STALL_TEST_TIMEOUT_MS
  );

  it("probes a file under the limit and refuses one over it without decoding", async () => {
    const path = join(dir, "over-long.wav");
    await writeTone(path, { seconds: 2 });

    expect(await probeMediaSeconds(path, { maxSeconds: 10 })).toBeCloseTo(2, 1);

    const probing = probeMediaSeconds(path, { maxSeconds: 1 });
    await expect(probing).rejects.toBeInstanceOf(MediaLimitError);
    await expect(probing).rejects.toMatchObject({ code: "media_too_long" });
  });
});

describe("convertAudio", () => {
  let longTone: string;

  beforeAll(async () => {
    // Long enough that the encode is still running under full test-suite
    // concurrency, so the abort test reliably kills a conversion in flight
    // rather than racing one that has already finished.
    longTone = join(dir, "convert-abort.wav");
    await writeTone(longTone, { seconds: 600 });
  });

  it("transcodes to the requested format", async () => {
    const output = join(dir, "tone.mp3");
    await convertAudio(wav, output, ".mp3", 128);
    expect(existsSync(output)).toBe(true);

    const session = await newSession();
    try {
      expect(await decodeInto(output, session)).not.toBeNull();
      expect(session.durationMs).toBeCloseTo(500, -2);
    } finally {
      session.free();
    }
  });

  it("rejects when the input does not exist", async () => {
    await expect(
      convertAudio(join(dir, "missing.wav"), join(dir, "missing.mp3"), ".mp3")
    ).rejects.toThrow();
  });

  it("treats a path holding shell syntax as one filename", async () => {
    const marker = join(dir, "convert-pwned");
    await expect(
      convertAudio(`x.wav; touch ${marker}; `, join(dir, "out.mp3"), ".mp3")
    ).rejects.toThrow();
    expect(existsSync(marker)).toBe(false);
  });

  it("kills the child and rejects with AbortError when aborted mid-convert", async () => {
    const output = join(dir, "convert-abort.mp3");

    const controller = new AbortController();
    let onFirstProgress = () => {};
    const convertingStarted = new Promise<void>((resolve) => {
      onFirstProgress = resolve;
    });

    const converting = convertAudio(longTone, output, ".mp3", 128, {
      signal: controller.signal,
      onProgress: onFirstProgress,
    });
    await convertingStarted;

    controller.abort();
    await expect(converting).rejects.toThrow(
      expect.objectContaining({ name: "AbortError" })
    );
  });

  it("rejects with AbortError and never spawns when already aborted", async () => {
    const controller = new AbortController();
    controller.abort();

    await expect(
      convertAudio(wav, join(dir, "pre-aborted.mp3"), ".mp3", 128, {
        signal: controller.signal,
      })
    ).rejects.toThrow(expect.objectContaining({ name: "AbortError" }));
    expect(existsSync(join(dir, "pre-aborted.mp3"))).toBe(false);
  });

  it("rejects with MediaTimeoutError (not AbortError) when the convert deadline expires", async () => {
    const output = join(dir, "convert-timeout.mp3");
    await expect(
      convertAudio(longTone, output, ".mp3", 128, {
        durationSeconds: 600,
        deadlineMs: 25,
      })
    ).rejects.toBeInstanceOf(MediaTimeoutError);
  });
});

describe("ffmpeg thread capping", () => {
  const threadIndices = (args: string[]) =>
    args.reduce<number[]>((indices, arg, index) => {
      if (arg === "-threads" && args[index + 1] === "1") indices.push(index);
      return indices;
    }, []);

  it("passes -threads 1 before -i when decoding", () => {
    const args = buildDecodeArgs("/tmp/input.wav");
    const inputAt = args.indexOf("-i");
    expect(inputAt).toBeGreaterThan(0);
    expect(threadIndices(args).some((i) => i < inputAt)).toBe(true);
  });

  it("passes -threads 1 for both decoder and encoder when converting", () => {
    const mp3Args = buildConvertArgs(
      "/tmp/in.wav",
      "/tmp/out.mp3",
      ".mp3",
      192
    );
    const mp3InputAt = mp3Args.indexOf("-i");
    const mp3Threads = threadIndices(mp3Args);
    expect(mp3Threads.some((i) => i < mp3InputAt)).toBe(true);
    expect(mp3Threads.some((i) => i > mp3InputAt)).toBe(true);

    const wavArgs = buildConvertArgs("/tmp/in.flac", "/tmp/out.wav", ".wav");
    const wavInputAt = wavArgs.indexOf("-i");
    const wavThreads = threadIndices(wavArgs);
    expect(wavThreads.some((i) => i < wavInputAt)).toBe(true);
    expect(wavThreads.some((i) => i > wavInputAt)).toBe(true);
  });
});

describe("ISO BMFF audio signature filtering and callback error propagation", () => {
  it("rejects AVIF, HEIC, and generic MP4 video ftyp headers while accepting M4A/M4B audio brands", () => {
    const ftyp = (major: string, compat: string[] = []) => {
      const size = 16 + compat.length * 4;
      const bytes = new Uint8Array(size);
      bytes[3] = size;
      bytes.set(new TextEncoder().encode("ftyp"), 4);
      bytes.set(new TextEncoder().encode(major), 8);
      compat.forEach((brand, index) => {
        bytes.set(new TextEncoder().encode(brand), 16 + index * 4);
      });
      return bytes;
    };

    expect(hasAudioSignature(ftyp("M4A ", ["isom", "iso2"]))).toBe(true);
    expect(hasAudioSignature(ftyp("M4B ", ["isom"]))).toBe(true);
    expect(hasAudioSignature(ftyp("isom", ["iso2", "M4A "]))).toBe(true);

    expect(hasAudioSignature(ftyp("avif", ["mif1", "avif"]))).toBe(false);
    expect(hasAudioSignature(ftyp("heic", ["mif1", "heic"]))).toBe(false);
    expect(hasAudioSignature(ftyp("mp42", ["isom", "avc1"]))).toBe(false);
    expect(hasAudioSignature(ftyp("isom", ["iso2", "mp41"]))).toBe(false);
  });

  it("propagates session.push and onProgress errors from decodeInto instead of returning null", async () => {
    const pushBoom = new Error("wasm session push exploded");
    const failingSession = {
      push() {
        throw pushBoom;
      },
      finish() {},
    };
    await expect(decodeInto(wav, failingSession as never)).rejects.toThrow(
      "wasm session push exploded"
    );

    const progressBoom = new Error("progress db write failed");
    const okSession = {
      push() {},
      finish() {},
    };
    const progressWav = join(dir, "progress-callback.wav");
    await writeTone(progressWav, { seconds: 5 });
    await expect(
      decodeInto(progressWav, okSession as never, {
        onProgress: async () => {
          throw progressBoom;
        },
      })
    ).rejects.toThrow("progress db write failed");
  });

  it("propagates onProgress errors from convertAudio instead of swallowing them", async () => {
    const src = join(dir, "convert-callback-src.wav");
    await writeTone(src, { seconds: 5 });
    const output = join(dir, "callback-error.mp3");
    await expect(
      convertAudio(src, output, ".mp3", 128, {
        onProgress: async () => {
          throw new Error("convert progress callback failed");
        },
      })
    ).rejects.toThrow("convert progress callback failed");
  });
});
