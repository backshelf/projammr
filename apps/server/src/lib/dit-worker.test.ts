import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { constants, gunzipSync, zstdCompressSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { concatBytes, objectRecord } from "@workspace/dit/pack";
import { buildPack } from "@workspace/dit/test-pack";
import { DitError, DitErrorCode, loadDit } from "@workspace/dit/wasm";
import { loadTextOnlyPack } from "./dit.js";
import {
  deepDiffInWorker,
  DitWorkerPool,
  materialiseInWorker,
  PackVerifyError,
  verifyPackRecordInWorker,
} from "./dit-worker-client.js";

const enc = new TextEncoder();
const KIND_BLOB = 1;
const KIND_TREE = 3;

function hashObject(kind: number, body: Uint8Array): string {
  return createHash("sha256")
    .update(Uint8Array.of(kind))
    .update(body)
    .digest("hex");
}

function encodeU32(value: number): Uint8Array {
  const buf = new Uint8Array(4);
  new DataView(buf.buffer).setUint32(0, value, true);
  return buf;
}

function encodeOptStr(value?: string): Uint8Array {
  if (value === undefined) return Uint8Array.of(0);
  const bytes = enc.encode(value);
  return Buffer.concat([Uint8Array.of(1), encodeU32(bytes.byteLength), bytes]);
}

function encodeTree(
  parts: {
    kind: 0 | 1 | 2;
    tag?: string;
    id?: string;
    leaves: { kind: 0 | 1; tag?: string; hash: string }[];
  }[]
): Uint8Array {
  return Buffer.concat([
    Uint8Array.of(1),
    encodeU32(parts.length),
    ...parts.map((part) =>
      Buffer.concat([
        Uint8Array.of(part.kind),
        encodeOptStr(part.tag),
        encodeOptStr(part.id),
        encodeU32(part.leaves.length),
        ...part.leaves.map((leaf) =>
          Buffer.concat([
            Uint8Array.of(leaf.kind),
            encodeOptStr(leaf.tag),
            Buffer.from(leaf.hash, "hex"),
          ])
        ),
      ])
    ),
  ]);
}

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

    const sharedGapHash = hashObject(KIND_BLOB, sharedGap);
    const beforeTrackHash = hashObject(KIND_BLOB, beforeTrack);
    const afterTrackHash = hashObject(KIND_BLOB, afterTrack);

    const fromTreeBody = encodeTree([
      { kind: 0, leaves: [{ kind: 0, hash: sharedGapHash }] },
      {
        kind: 1,
        tag: "MidiTrack",
        id: "1",
        leaves: [{ kind: 0, hash: beforeTrackHash }],
      },
    ]);
    const toTreeBody = encodeTree([
      { kind: 0, leaves: [{ kind: 0, hash: sharedGapHash }] },
      {
        kind: 1,
        tag: "MidiTrack",
        id: "1",
        leaves: [{ kind: 0, hash: afterTrackHash }],
      },
    ]);
    const fromTreeHash = hashObject(KIND_TREE, fromTreeBody);
    const toTreeHash = hashObject(KIND_TREE, toTreeBody);

    const store = new Map<string, { kind: number; body: Uint8Array }>([
      [fromTreeHash, { kind: KIND_TREE, body: fromTreeBody }],
      [toTreeHash, { kind: KIND_TREE, body: toTreeBody }],
      [sharedGapHash, { kind: KIND_BLOB, body: sharedGap }],
      [beforeTrackHash, { kind: KIND_BLOB, body: beforeTrack }],
      [afterTrackHash, { kind: KIND_BLOB, body: afterTrack }],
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
    const valid = objectRecord("verified payload", KIND_BLOB);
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
    const big = objectRecord(new Uint8Array(2048), KIND_BLOB);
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
      Uint8Array.of(KIND_BLOB),
      new Uint8Array(2048),
    ]);
    const undeclaredFrame = zstdCompressSync(rawUndeclared, {
      params: { [constants.ZSTD_c_contentSizeFlag]: 0 },
    });
    const undeclaredHash = createHash("sha256")
      .update(rawUndeclared)
      .digest("hex");
    await expect(
      verifyPackRecordInWorker(undeclaredHash, KIND_BLOB, undeclaredFrame, 1024)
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
