import { constants } from "node:zlib";
import { describe, expect, it } from "bun:test";
import { HTTPException } from "hono/http-exception";
import {
  concatBytes,
  objectRecord,
  packOf,
  recordBytes,
} from "@backshelf/dit-wasm/test-pack";
import {
  type DitWorkerCallOptions,
  type VerifyPackBatchItem,
  type VerifyPackBatchResult,
  verifyPackBatchInWorker,
} from "./dit-worker-client.js";
import { packRecords, type PackRecord } from "./object-pack.js";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function streamOf(...chunks: Uint8Array[]): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
}

async function collect(
  body: ReadableStream<Uint8Array> | null
): Promise<PackRecord[]> {
  const out: PackRecord[] = [];
  for await (const record of packRecords(body)) out.push(record);
  return out;
}

describe("packRecords", () => {
  it("yields nothing for a null or empty body", async () => {
    expect(await collect(null)).toEqual([]);
    expect(await collect(streamOf())).toEqual([]);
  });

  it("verifies and yields records split across arbitrary chunk boundaries", async () => {
    const a = objectRecord("first record", 1);
    const b = objectRecord("second record", 5);
    const pack = packOf(a, b);
    // Split across small uneven chunks to exercise byteReader + worker framing.
    const chunks: Uint8Array[] = [];
    for (let at = 0; at < pack.length; at += 13) {
      chunks.push(pack.subarray(at, at + 13));
    }

    const records = await collect(streamOf(...chunks));

    expect(records.map((r) => ({ hash: r.hash, kind: r.kind }))).toEqual([
      { hash: a.hash, kind: a.kind },
      { hash: b.hash, kind: b.kind },
    ]);
    expect(Buffer.from(records[0]!.frame).equals(Buffer.from(a.frame))).toBe(
      true
    );
    expect(Buffer.from(records[1]!.frame).equals(Buffer.from(b.frame))).toBe(
      true
    );
  });

  it("yields valid records before rejecting on a bad record", async () => {
    const good = objectRecord("good", 1);
    const bad = objectRecord("bad", 1);
    const stream = streamOf(
      packOf(good),
      recordBytes({ ...bad, hash: "00".repeat(32) })
    );

    const seen: PackRecord[] = [];
    let thrown: unknown;
    try {
      for await (const record of packRecords(stream)) {
        seen.push(record);
      }
    } catch (error) {
      thrown = error;
    }

    expect(seen).toHaveLength(1);
    expect(seen[0]!.hash).toBe(good.hash);
    expect(thrown).toBeInstanceOf(HTTPException);
    expect((thrown as HTTPException).status).toBe(400);
    expect((thrown as HTTPException).message).toContain(
      "does not match its content"
    );
  });

  it("rejects unknown kind, truncated record, bad zstd frame, kind mismatch, and oversized header", async () => {
    const expectStatus = async (
      bytes: Uint8Array,
      status: 400 | 413,
      pattern: RegExp
    ) => {
      try {
        await collect(streamOf(bytes));
        expect.unreachable(`expected HTTPException ${status}`);
      } catch (error) {
        expect(error).toBeInstanceOf(HTTPException);
        expect((error as HTTPException).status).toBe(status);
        expect((error as HTTPException).message).toMatch(pattern);
      }
    };

    const badKind = recordBytes(objectRecord("bad kind", 1));
    badKind[32] = 6;
    await expectStatus(badKind, 400, /unknown kind/);

    const whole = recordBytes(objectRecord("cut", 1));
    await expectStatus(whole.subarray(0, 10), 400, /truncated/);
    await expectStatus(whole.subarray(0, whole.length - 1), 400, /truncated/);

    const sample = objectRecord("frame", 1);
    await expectStatus(
      recordBytes({ ...sample, frame: new Uint8Array([1, 2, 3, 4]) }),
      400,
      /not one zstd frame/
    );
    await expectStatus(
      recordBytes({
        ...sample,
        frame: concatBytes(sample.frame, sample.frame),
      }),
      400,
      /not one zstd frame/
    );

    await expectStatus(
      recordBytes(objectRecord("mismatch", 1, 2)),
      400,
      /does not start with its kind byte 1/
    );

    await expectStatus(
      recordBytes(sample, 64 * 1024 * 1024 + 1).subarray(0, 37),
      413,
      /limit/
    );
  });

  it("verifies zstd frames that omit content size in the header", async () => {
    const rec = objectRecord("no content size header", 1, 1, {
      [constants.ZSTD_c_contentSizeFlag]: 0,
    });
    const records = await collect(streamOf(packOf(rec)));
    expect(records).toHaveLength(1);
    expect(records[0]!.hash).toBe(rec.hash);
    expect(Buffer.from(records[0]!.frame).equals(Buffer.from(rec.frame))).toBe(
      true
    );
  });

  it("cancels and unlocks the body stream when rejecting early on a malformed record", async () => {
    let cancelled = false;
    const badHeader = recordBytes(objectRecord("bad", 1));
    badHeader[32] = 6;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(badHeader);
        controller.enqueue(new Uint8Array(64));
      },
      cancel() {
        cancelled = true;
      },
    });

    await expect(collect(stream)).rejects.toBeInstanceOf(HTTPException);
    expect(cancelled).toBe(true);
    expect(stream.locked).toBe(false);
  });

  it("verifies multi-batch packs split across arbitrary chunk boundaries in exact input order", async () => {
    const records = Array.from({ length: 85 }, (_, i) =>
      objectRecord(
        `multi-batch-record-${i}`,
        ((i % 5) + 1) as 1 | 2 | 3 | 4 | 5
      )
    );
    const pack = packOf(...records);
    const chunks: Uint8Array[] = [];
    for (let at = 0; at < pack.length; at += 97) {
      chunks.push(pack.subarray(at, at + 97));
    }

    const verified = await collect(streamOf(...chunks));

    expect(verified).toHaveLength(records.length);
    for (let i = 0; i < records.length; i++) {
      expect(verified[i]!.hash).toBe(records[i]!.hash);
      expect(verified[i]!.kind).toBe(records[i]!.kind);
      expect(
        Buffer.from(verified[i]!.frame).equals(Buffer.from(records[i]!.frame))
      ).toBe(true);
    }
  });

  it("reports the earliest failing record in stream order even when a later batch fails first", async () => {
    const records = Array.from({ length: 12 }, (_, i) =>
      objectRecord(`rec-${i}`, 1)
    );
    // Corrupt record 2 (in batch 0) and record 6 (in batch 1).
    const rawRecords = records.map((rec, i) => {
      if (i === 2) return recordBytes({ ...rec, hash: "aa".repeat(32) });
      if (i === 6) return recordBytes({ ...rec, hash: "bb".repeat(32) });
      return recordBytes(rec);
    });

    const batch0Gate = deferred<void>();
    const batch1Done = deferred<void>();
    let batchCalls = 0;

    const verifyBatch = async (
      items: readonly VerifyPackBatchItem[],
      maxObjectBytes: number,
      callOptions?: DitWorkerCallOptions
    ): Promise<VerifyPackBatchResult> => {
      const batchIndex = batchCalls++;
      if (batchIndex === 0) {
        // Wait until batch 1 has already failed and settled.
        await batch1Done.promise;
        await batch0Gate.promise;
      }
      const res = await verifyPackBatchInWorker(
        items,
        maxObjectBytes,
        callOptions
      );
      if (batchIndex === 1) {
        batch1Done.resolve();
        batch0Gate.resolve();
      }
      return res;
    };

    let cancelled = false;
    const pack = concatBytes(...rawRecords);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(pack);
        controller.close();
      },
      cancel() {
        cancelled = true;
      },
    });

    const seen: PackRecord[] = [];
    let thrown: unknown;
    try {
      for await (const rec of packRecords(stream, {
        verifyBatch,
        batchRecords: 4,
        maxInFlightBatches: 3,
      })) {
        seen.push(rec);
      }
    } catch (error) {
      thrown = error;
    }

    // Records 0 and 1 preceded record 2; record 2's error must win over record 6's.
    expect(seen.map((r) => r.hash)).toEqual([
      records[0]!.hash,
      records[1]!.hash,
    ]);
    expect(thrown).toBeInstanceOf(HTTPException);
    expect((thrown as HTTPException).status).toBe(400);
    expect((thrown as HTTPException).message).toContain("aa".repeat(32));
    expect(stream.locked).toBe(false);
    expect(cancelled).toBe(false); // stream already reached EOF before failure
  });

  it("yields all valid preceding batches before throwing a later header error and cancels the stream", async () => {
    const valid = Array.from({ length: 6 }, (_, i) =>
      objectRecord(`before-bad-header-${i}`, 1)
    );
    const badHeader = recordBytes(objectRecord("bad-kind", 1));
    badHeader[32] = 6;
    const trailing = new Uint8Array(128);

    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(concatBytes(packOf(...valid), badHeader, trailing));
        // Intentionally do not close: error should cancel the stream.
      },
      cancel() {
        cancelled = true;
      },
    });

    const seen: PackRecord[] = [];
    let thrown: unknown;
    try {
      for await (const rec of packRecords(stream, {
        batchRecords: 4,
        maxInFlightBatches: 2,
      })) {
        seen.push(rec);
      }
    } catch (error) {
      thrown = error;
    }

    expect(seen.map((r) => r.hash)).toEqual(valid.map((r) => r.hash));
    expect(thrown).toBeInstanceOf(HTTPException);
    expect((thrown as HTTPException).status).toBe(400);
    expect((thrown as HTTPException).message).toMatch(/unknown kind/);
    expect(cancelled).toBe(true);
    expect(stream.locked).toBe(false);
  });

  it("cancels queued worker batches and unlocks the stream without unhandled rejections when a consumer stops early", async () => {
    const records = Array.from({ length: 16 }, (_, i) =>
      objectRecord(`early-stop-${i}`, 1)
    );
    const pack = packOf(...records);

    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(pack);
        // Leave open so cancellation is exercised.
      },
      cancel() {
        cancelled = true;
      },
    });

    const abortedBatches: number[] = [];
    const gates: Array<ReturnType<typeof deferred<VerifyPackBatchResult>>> = [];
    let calls = 0;

    const verifyBatch = (
      items: readonly VerifyPackBatchItem[],
      maxObjectBytes: number,
      callOptions?: DitWorkerCallOptions
    ): Promise<VerifyPackBatchResult> => {
      const idx = calls++;
      if (idx === 0) {
        return verifyPackBatchInWorker(items, maxObjectBytes, callOptions);
      }
      const gate = deferred<VerifyPackBatchResult>();
      gates.push(gate);
      callOptions?.signal?.addEventListener(
        "abort",
        () => {
          abortedBatches.push(idx);
          gate.reject(new DOMException("aborted", "AbortError"));
        },
        { once: true }
      );
      return gate.promise;
    };

    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);

    try {
      const seen: PackRecord[] = [];
      for await (const rec of packRecords(stream, {
        verifyBatch,
        batchRecords: 4,
        maxInFlightBatches: 3,
      })) {
        seen.push(rec);
        // Simulate storage_limit refusal after consuming the first record.
        if (seen.length === 1) break;
      }

      await new Promise((r) => setTimeout(r, 10));

      expect(seen).toHaveLength(1);
      expect(abortedBatches.length).toBeGreaterThanOrEqual(1);
      expect(cancelled).toBe(true);
      expect(stream.locked).toBe(false);
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  it("dispatches batched records concurrently across multiple workers rather than serially one by one", async () => {
    const records = Array.from({ length: 12 }, (_, i) =>
      objectRecord(`concurrent-${i}`, 1)
    );
    const pack = packOf(...records);

    let active = 0;
    let peakActive = 0;
    const batchSizes: number[] = [];
    const twoInFlight = deferred<void>();

    const verifyBatch = async (
      items: readonly VerifyPackBatchItem[],
      maxObjectBytes: number,
      callOptions?: DitWorkerCallOptions
    ): Promise<VerifyPackBatchResult> => {
      batchSizes.push(items.length);
      active++;
      peakActive = Math.max(peakActive, active);
      if (active >= 2) {
        twoInFlight.resolve();
      }
      try {
        // Wait until at least two batches are simultaneously in flight; this
        // fails if packRecords reverts to serial single-record verification.
        await Promise.race([
          twoInFlight.promise,
          new Promise<never>((_, reject) =>
            setTimeout(
              () =>
                reject(
                  new Error("verification did not overlap across workers")
                ),
              2000
            )
          ),
        ]);
        return await verifyPackBatchInWorker(
          items,
          maxObjectBytes,
          callOptions
        );
      } finally {
        active--;
      }
    };

    const verified: PackRecord[] = [];
    for await (const rec of packRecords(streamOf(pack), {
      verifyBatch,
      batchRecords: 4,
      maxInFlightBatches: 2,
    })) {
      verified.push(rec);
    }

    expect(verified).toHaveLength(records.length);
    expect(peakActive).toBe(2);
    expect(batchSizes).toEqual([4, 4, 4]);
  });

  it("enforces the in-flight byte budget while still permitting a single record larger than the budget alone", async () => {
    // Create records whose compressed frames are small (~40 bytes) and one larger frame (~500 bytes).
    const smallA = objectRecord("a".repeat(20), 1);
    const large = objectRecord(crypto.getRandomValues(new Uint8Array(512)), 1);
    const smallB = objectRecord("b".repeat(20), 1);
    const pack = packOf(smallA, large, smallB);

    const budget = 100; // Smaller than `large.frame.byteLength` (~525 bytes)
    expect(large.frame.byteLength).toBeGreaterThan(budget);

    let inFlightBytes = 0;
    let maxMultiBatchBytes = 0;
    const dispatchedSizes: number[] = [];

    const verifyBatch = async (
      items: readonly VerifyPackBatchItem[],
      maxObjectBytes: number,
      callOptions?: DitWorkerCallOptions
    ): Promise<VerifyPackBatchResult> => {
      const bytes = items.reduce((sum, item) => sum + item.frame.byteLength, 0);
      dispatchedSizes.push(items.length);
      inFlightBytes += bytes;
      if (inFlightBytes > bytes) {
        maxMultiBatchBytes = Math.max(maxMultiBatchBytes, inFlightBytes);
      }
      try {
        return await verifyPackBatchInWorker(
          items,
          maxObjectBytes,
          callOptions
        );
      } finally {
        inFlightBytes -= bytes;
      }
    };

    const verified: PackRecord[] = [];
    for await (const rec of packRecords(streamOf(pack), {
      verifyBatch,
      batchRecords: 8,
      batchBytes: budget,
      maxInFlightBatches: 4,
      maxInFlightBytes: budget,
    })) {
      verified.push(rec);
    }

    expect(verified.map((r) => r.hash)).toEqual([
      smallA.hash,
      large.hash,
      smallB.hash,
    ]);
    // `large` must have been dispatched alone in its own 1-record batch.
    expect(dispatchedSizes).toEqual([1, 1, 1]);
    expect(maxMultiBatchBytes).toBeLessThanOrEqual(budget);
  });
});
