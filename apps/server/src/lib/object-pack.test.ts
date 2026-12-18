import { constants } from "node:zlib";
import { describe, expect, it } from "bun:test";
import { HTTPException } from "hono/http-exception";
import {
  concatBytes,
  objectRecord,
  packOf,
  recordBytes,
} from "@backshelf/dit-wasm/test-pack";
import { packRecords, type PackRecord } from "./object-pack.js";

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
});
