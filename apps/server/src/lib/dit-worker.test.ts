import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { constants, gunzipSync, zstdCompressSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import {
  buildPack,
  concatBytes,
  encodeTree,
  objectRecord,
} from "@backshelf/dit-wasm/test-pack";
import {
  DitError,
  DitErrorCode,
  ObjectKind,
  loadDit,
} from "@backshelf/dit-wasm/wasm";
import { loadTextOnlyPack } from "./dit.js";
import {
  deepDiffInWorker,
  DitWorkerPool,
  materialiseInWorker,
  PackVerifyError,
  verifyPackBatchInWorker,
  verifyPackRecordInWorker,
} from "./dit-worker-client.js";

const enc = new TextEncoder();

let tempDir: string;

beforeAll(async () => {
  tempDir = await mkdtemp(join(tmpdir(), "dit-worker-test-"));
});

afterAll(async () => {
  await rm(tempDir, { recursive: true, force: true });
});

describe("dit worker operations", () => {
  it("computes deepDiff identically to in-process loadDit()", async () => {
    const sharedGap = enc.encode("<LiveSet/>");
    const beforeTrack = enc.encode(
      `<MidiTrack Id="1"><DeviceChain><Mixer><Volume><Manual Value="1.0" /></Volume></Mixer></DeviceChain></MidiTrack>`
    );
    const afterTrack = enc.encode(
      `<MidiTrack Id="1"><DeviceChain><Mixer><Volume><Manual Value="0.501187" /></Volume></Mixer></DeviceChain></MidiTrack>`
    );

    const dit = loadDit();
    const sharedGapHash = dit.objectHash(ObjectKind.Blob, sharedGap);
    const beforeTrackHash = dit.objectHash(ObjectKind.Blob, beforeTrack);
    const afterTrackHash = dit.objectHash(ObjectKind.Blob, afterTrack);

    const fromTreeBody = encodeTree({
      parts: [
        { kind: "gap", leaves: [{ kind: "text", object: sharedGapHash }] },
        {
          kind: "track",
          tag: "MidiTrack",
          id: "1",
          leaves: [{ kind: "text", object: beforeTrackHash }],
        },
      ],
    });
    const toTreeBody = encodeTree({
      parts: [
        { kind: "gap", leaves: [{ kind: "text", object: sharedGapHash }] },
        {
          kind: "track",
          tag: "MidiTrack",
          id: "1",
          leaves: [{ kind: "text", object: afterTrackHash }],
        },
      ],
    });
    const fromTreeHash = dit.objectHash(ObjectKind.Tree, fromTreeBody);
    const toTreeHash = dit.objectHash(ObjectKind.Tree, toTreeBody);

    const store = new Map<string, { kind: number; body: Uint8Array }>([
      [fromTreeHash, { kind: ObjectKind.Tree, body: fromTreeBody }],
      [toTreeHash, { kind: ObjectKind.Tree, body: toTreeBody }],
      [sharedGapHash, { kind: ObjectKind.Blob, body: sharedGap }],
      [beforeTrackHash, { kind: ObjectKind.Blob, body: beforeTrack }],
      [afterTrackHash, { kind: ObjectKind.Blob, body: afterTrack }],
    ]);
    const kindByHash = new Map(
      [...store.entries()].map(([hash, entry]) => [hash, entry.kind] as const)
    );

    const pack = await loadTextOnlyPack(
      fromTreeHash,
      toTreeHash,
      kindByHash,
      async (hash) => store.get(hash)!.body
    );
    const fromTreeBytes = Buffer.from(fromTreeHash, "hex");
    const toTreeBytes = Buffer.from(toTreeHash, "hex");

    const expected = loadDit().deepDiff(
      "ableton",
      Uint8Array.from(pack),
      fromTreeBytes,
      toTreeBytes,
      { samplesReplaced: ["kick.wav"] }
    );
    const actual = await deepDiffInWorker(
      "ableton",
      pack,
      fromTreeBytes,
      toTreeBytes,
      { samplesReplaced: ["kick.wav"] }
    );

    expect(actual).toEqual(expected);
  });

  it("materialises raw and gzipped sets identically to in-process loadDit()", async () => {
    const chunks = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      "<Ableton><LiveSet><Tracks/></LiveSet></Ableton>",
    ];
    const { pack, treeId, sideId } = buildPack(chunks);
    const expectedXml = loadDit().materialise("ableton", pack, treeId, sideId);

    const rawXml = await materialiseInWorker(
      "ableton",
      Uint8Array.from(pack),
      treeId,
      sideId,
      { gzip: false }
    );
    expect(Buffer.from(rawXml).equals(Buffer.from(expectedXml))).toBe(true);

    const gzipped = await materialiseInWorker(
      "ableton",
      Uint8Array.from(pack),
      treeId,
      sideId,
      { gzip: true }
    );
    expect(
      Buffer.from(gunzipSync(gzipped)).equals(Buffer.from(expectedXml))
    ).toBe(true);
  });

  it("verifies valid pack records and maps invalid records to PackVerifyError codes", async () => {
    const valid = objectRecord("verified payload", ObjectKind.Blob);
    const expectedCopy = Uint8Array.from(valid.frame);

    const returned = await verifyPackRecordInWorker(
      valid.hash,
      valid.kind,
      Uint8Array.from(valid.frame),
      64 * 1024 * 1024
    );
    expect(Buffer.from(returned).equals(Buffer.from(expectedCopy))).toBe(true);

    // Not one zstd frame (garbage bytes and concatenated frames).
    await expect(
      verifyPackRecordInWorker(
        valid.hash,
        valid.kind,
        new Uint8Array([1, 2, 3, 4]),
        1024
      )
    ).rejects.toMatchObject({
      name: "PackVerifyError",
      code: "not_one_frame",
    });

    await expect(
      verifyPackRecordInWorker(
        valid.hash,
        valid.kind,
        concatBytes(expectedCopy, expectedCopy),
        64 * 1024
      )
    ).rejects.toMatchObject({
      name: "PackVerifyError",
      code: "not_one_frame",
    });

    // Declared size over limit.
    const big = objectRecord(new Uint8Array(2048), ObjectKind.Blob);
    await expect(
      verifyPackRecordInWorker(
        big.hash,
        big.kind,
        Uint8Array.from(big.frame),
        1024
      )
    ).rejects.toMatchObject({
      name: "PackVerifyError",
      code: "too_large",
    });

    // Undeclared size over limit.
    const rawUndeclared = Buffer.concat([
      Uint8Array.of(ObjectKind.Blob),
      new Uint8Array(2048),
    ]);
    const undeclaredFrame = zstdCompressSync(rawUndeclared, {
      params: { [constants.ZSTD_c_contentSizeFlag]: 0 },
    });
    const undeclaredHash = createHash("sha256")
      .update(rawUndeclared)
      .digest("hex");
    await expect(
      verifyPackRecordInWorker(
        undeclaredHash,
        ObjectKind.Blob,
        undeclaredFrame,
        1024
      )
    ).rejects.toMatchObject({
      name: "PackVerifyError",
      code: "too_large",
    });

    // Kind mismatch.
    const wrongKind = objectRecord("wrong kind", 1, 2);
    await expect(
      verifyPackRecordInWorker(
        wrongKind.hash,
        wrongKind.kind,
        Uint8Array.from(wrongKind.frame),
        64 * 1024
      )
    ).rejects.toMatchObject({
      name: "PackVerifyError",
      code: "kind_mismatch",
    });

    // Hash mismatch.
    const wrongHash = "00".repeat(32);
    try {
      await verifyPackRecordInWorker(
        wrongHash,
        valid.kind,
        Uint8Array.from(expectedCopy),
        64 * 1024
      );
      expect.unreachable("expected hash mismatch to throw");
    } catch (error) {
      expect(error).toBeInstanceOf(PackVerifyError);
      expect((error as PackVerifyError).code).toBe("hash_mismatch");
    }
  });

  it("verifies pack batches in order and stops at the first invalid record with preceding frames preserved", async () => {
    expect(await verifyPackBatchInWorker([], 64 * 1024)).toEqual({
      frames: [],
    });

    const a = objectRecord("batch-a", ObjectKind.Blob);
    const b = objectRecord("batch-b", ObjectKind.Tree);
    const c = objectRecord("batch-c", ObjectKind.Commit);

    const allOk = await verifyPackBatchInWorker(
      [
        { hash: a.hash, objectKind: a.kind, frame: Uint8Array.from(a.frame) },
        { hash: b.hash, objectKind: b.kind, frame: Uint8Array.from(b.frame) },
        { hash: c.hash, objectKind: c.kind, frame: Uint8Array.from(c.frame) },
      ],
      64 * 1024
    );
    expect(allOk.failure).toBeUndefined();
    expect(allOk.frames).toHaveLength(3);
    expect(Buffer.from(allOk.frames[0]!).equals(Buffer.from(a.frame))).toBe(
      true
    );
    expect(Buffer.from(allOk.frames[1]!).equals(Buffer.from(b.frame))).toBe(
      true
    );
    expect(Buffer.from(allOk.frames[2]!).equals(Buffer.from(c.frame))).toBe(
      true
    );

    // Failure at index 1 must return frame 0 and stop before index 2.
    const partial = await verifyPackBatchInWorker(
      [
        { hash: a.hash, objectKind: a.kind, frame: Uint8Array.from(a.frame) },
        {
          hash: "00".repeat(32),
          objectKind: b.kind,
          frame: Uint8Array.from(b.frame),
        },
        {
          hash: c.hash,
          objectKind: c.kind,
          frame: new Uint8Array([1, 2, 3, 4]),
        },
      ],
      64 * 1024
    );
    expect(partial.failure).toEqual({ index: 1, code: "hash_mismatch" });
    expect(partial.frames).toHaveLength(1);
    expect(Buffer.from(partial.frames[0]!).equals(Buffer.from(a.frame))).toBe(
      true
    );

    // Failure at index 0 returns no frames.
    const firstBad = await verifyPackBatchInWorker(
      [
        {
          hash: a.hash,
          objectKind: a.kind,
          frame: new Uint8Array([9, 9, 9]),
        },
        { hash: b.hash, objectKind: b.kind, frame: Uint8Array.from(b.frame) },
      ],
      64 * 1024
    );
    expect(firstBad.failure).toEqual({ index: 0, code: "not_one_frame" });
    expect(firstBad.frames).toEqual([]);
  });

  it("executes concurrent verifyPackBatch jobs across multiple worker slots", async () => {
    const barrierWorker = join(tempDir, "barrier-worker.ts");
    await writeFile(
      barrierWorker,
      `
      const workerSelf = globalThis as unknown as Worker;
      workerSelf.addEventListener("message", (event: MessageEvent) => {
        const req = event.data as {
          id: number;
          kind: string;
          items: Array<{ frame: ArrayBuffer }>;
        };
        const frames = req.items.map((item) => item.frame);
        setTimeout(() => {
          workerSelf.postMessage(
            { id: req.id, ok: true, kind: "verifyPackBatch", frames },
            frames
          );
        }, 40);
      });
      `
    );

    const pool = new DitWorkerPool({
      maxWorkers: 2,
      idleTimeoutMs: 0,
      workerPath: barrierWorker,
    });
    try {
      expect(pool.concurrency).toBe(2);
      const [first, second] = await Promise.all([
        pool.verifyPackBatch(
          [
            { hash: "a", objectKind: 1, frame: new Uint8Array([1]) },
            { hash: "b", objectKind: 1, frame: new Uint8Array([2]) },
          ],
          1024
        ),
        pool.verifyPackBatch(
          [{ hash: "c", objectKind: 1, frame: new Uint8Array([3]) }],
          1024
        ),
      ]);
      expect(first.frames.map((f) => [...f])).toEqual([[1], [2]]);
      expect(second.frames.map((f) => [...f])).toEqual([[3]]);
    } finally {
      pool.close();
    }
  });
});

describe("DitWorkerPool resilience and lifecycle", () => {
  it("propagates DitError and RangeError cleanly without wedging subsequent requests", async () => {
    const pool = new DitWorkerPool({ maxWorkers: 1, idleTimeoutMs: 0 });
    try {
      const missingId = new Uint8Array(32);
      try {
        await pool.materialise(
          "ableton",
          new Uint8Array(0),
          missingId,
          missingId
        );
        expect.unreachable("expected DitError");
      } catch (error) {
        expect(error).toBeInstanceOf(DitError);
        expect((error as DitError).code).toBe(DitErrorCode.Corrupt);
      }

      await expect(
        pool.deepDiff(
          "ableton",
          new Uint8Array(0),
          new Uint8Array(4),
          new Uint8Array(32)
        )
      ).rejects.toBeInstanceOf(RangeError);

      // Pool must remain healthy after both errors.
      const { pack, treeId, sideId } = buildPack(["<LiveSet/>"]);
      const xml = await pool.materialise("ableton", pack, treeId, sideId);
      expect(new TextDecoder().decode(xml)).toBe("<LiveSet/>");
    } finally {
      pool.close();
    }
  });

  it("recovers cleanly after an uncaught worker crash", async () => {
    const crashWorker = join(tempDir, "crash-worker.ts");
    await writeFile(
      crashWorker,
      `
      const workerSelf = globalThis as unknown as Worker;
      workerSelf.addEventListener("message", (event: MessageEvent) => {
        const req = event.data as { id: number; hash: string; frame: ArrayBuffer };
        if (req.hash === "crash") {
          throw new Error("simulated worker crash");
        }
        workerSelf.postMessage(
          { id: req.id, ok: true, kind: "verifyPackRecord", frame: req.frame },
          [req.frame]
        );
      });
      `
    );

    const pool = new DitWorkerPool({
      maxWorkers: 1,
      idleTimeoutMs: 0,
      workerPath: crashWorker,
    });
    try {
      await expect(
        pool.verifyPackRecord("crash", 1, new Uint8Array([9]), 1024)
      ).rejects.toThrow(/simulated worker crash|dit worker/i);

      const ok = await pool.verifyPackRecord(
        "healthy",
        1,
        new Uint8Array([42]),
        1024
      );
      expect([...ok]).toEqual([42]);
    } finally {
      pool.close();
    }
  });

  it("handles pre-aborted signals, in-flight timeouts, and queued aborts without wedging", async () => {
    const slowWorker = join(tempDir, "slow-worker.ts");
    await writeFile(
      slowWorker,
      `
      const workerSelf = globalThis as unknown as Worker;
      workerSelf.addEventListener("message", (event: MessageEvent) => {
        const req = event.data as { id: number; hash: string; frame: ArrayBuffer };
        if (req.hash === "hang") {
          // Intentionally never reply to simulate a stuck CPU call.
          return;
        }
        if (req.hash === "delay") {
          setTimeout(() => {
            workerSelf.postMessage(
              { id: req.id, ok: true, kind: "verifyPackRecord", frame: req.frame },
              [req.frame]
            );
          }, 80);
          return;
        }
        workerSelf.postMessage(
          { id: req.id, ok: true, kind: "verifyPackRecord", frame: req.frame },
          [req.frame]
        );
      });
      `
    );

    const pool = new DitWorkerPool({
      maxWorkers: 1,
      idleTimeoutMs: 0,
      workerPath: slowWorker,
    });
    try {
      // Pre-aborted signal rejects immediately.
      const preAborted = new AbortController();
      preAborted.abort();
      await expect(
        pool.verifyPackRecord("ok", 1, new Uint8Array([1]), 1024, {
          signal: preAborted.signal,
        })
      ).rejects.toThrow(/abort/i);

      // In-flight timeout kills the wedged worker and recovers for the next request.
      await expect(
        pool.verifyPackRecord("hang", 1, new Uint8Array([2]), 1024, {
          timeoutMs: 40,
        })
      ).rejects.toThrow(/timed out/i);

      // Aborting a queued job does not disturb the active job.
      const queuedAbort = new AbortController();
      const first = pool.verifyPackRecord(
        "delay",
        1,
        new Uint8Array([7]),
        1024
      );
      const second = pool.verifyPackRecord("ok", 1, new Uint8Array([8]), 1024, {
        signal: queuedAbort.signal,
      });
      queuedAbort.abort();

      await expect(second).rejects.toThrow(/abort/i);
      expect([...(await first)]).toEqual([7]);
    } finally {
      pool.close();
    }
  });

  it("allows a process using the shared pool to exit cleanly without calling close()", async () => {
    const script = join(tempDir, "clean-exit.ts");
    const clientUrl = new URL("./dit-worker-client.ts", import.meta.url).href;
    await writeFile(
      script,
      `
      import { createHash } from "node:crypto";
      import { zstdCompressSync } from "node:zlib";
      import { verifyPackRecordInWorker } from ${JSON.stringify(clientUrl)};
      const raw = Buffer.concat([Uint8Array.of(1), Buffer.from("clean exit check")]);
      const hash = createHash("sha256").update(raw).digest("hex");
      const frame = Uint8Array.from(zstdCompressSync(raw));
      const out = await verifyPackRecordInWorker(hash, 1, frame, 64 * 1024);
      if (out.byteLength === 0) process.exit(2);
      `
    );

    const proc = Bun.spawn([process.execPath, script], {
      cwd: process.cwd(),
      stdio: ["ignore", "pipe", "pipe"],
    });
    const exitCode = await proc.exited;
    const stderr = await new Response(proc.stderr).text();
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
  });
});
