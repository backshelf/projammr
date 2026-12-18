import {
  type ObjectKindValue,
  PACK_HEADER_BYTES,
  loadDit,
} from "@backshelf/dit-wasm/wasm";
import { HTTPException } from "hono/http-exception";
import { byteReader } from "./byte-reader.js";
import {
  PackVerifyError,
  verifyPackRecordInWorker,
} from "./dit-worker-client.js";

/*
 * A pack is the objects one push uploads, as a run of records:
 *
 *   [id 32][kind u8][length u32 LE][zstd frame of `length` bytes]
 *
 * The frame is the object's file in dit's own store, unchanged: it
 * decompresses to the kind byte followed by the body, and `id` is the raw
 * SHA-256 of those decompressed bytes. The header's kind repeats the frame's
 * first byte so a record is classified before it is decompressed; the two
 * must agree. The frame is exactly one complete zstd frame, with nothing
 * before or after it, because it is stored as sent. Records are read and
 * verified one at a time as the body arrives (its length is declared up front
 * and held to the upload limit before the first byte is read) and handed on
 * in turn, and the route takes them into the repo in groups. A bad record
 * ends the pack: the records before it, its own group's included, are taken
 * and stay.
 */

/** The most bytes an object may take, as its frame or decompressed. */
const MAX_OBJECT_BYTES = 64 * 1024 * 1024;

/** One verified record: its object's hash, kind, and frame as dit sent it. */
export type PackRecord = {
  hash: string;
  kind: ObjectKindValue;
  frame: Uint8Array;
};

const tooLarge = () =>
  new HTTPException(413, {
    message: `Object is over the ${MAX_OBJECT_BYTES}-byte limit`,
  });

/**
 * A body that stops inside a record. A pack over a proxy's body limit arrives
 * this way, cut short rather than refused.
 */
const truncated = () =>
  new HTTPException(400, {
    message: "Pack is truncated: the body ended inside a record",
  });

/**
 * Verifies `frame` in the dit worker: it must be exactly one complete zstd
 * frame within the byte limit, decompress to a buffer starting with `kind`,
 * and hash to `hash`. Maps worker validation failures to HTTP exceptions and
 * returns the frame bytes transferred back from the worker.
 */
async function verifyFrame(
  hash: string,
  kind: number,
  frame: Uint8Array
): Promise<Uint8Array> {
  try {
    return await verifyPackRecordInWorker(hash, kind, frame, MAX_OBJECT_BYTES);
  } catch (error) {
    if (error instanceof PackVerifyError) {
      switch (error.code) {
        case "too_large":
          throw tooLarge();
        case "not_one_frame":
          throw new HTTPException(400, {
            message: `Object ${hash} is not one zstd frame`,
          });
        case "kind_mismatch":
          throw new HTTPException(400, {
            message: `Object ${hash} does not start with its kind byte ${kind}`,
          });
        case "hash_mismatch":
          throw new HTTPException(400, {
            message: `Object ${hash} does not match its content`,
          });
      }
    }
    throw error;
  }
}

/**
 * The records of the pack `body` carries, each verified before it is yielded:
 * its frame is within the limit and arrived whole, its kind is one dit
 * writes, its frame is exactly one zstd frame, and its id is the hash of its
 * content. The first record that fails
 * ends the pack with a 400, or a 413 for one over the limit. A request with no
 * body is an empty pack.
 */
export async function* packRecords(
  body: ReadableStream<Uint8Array> | null
): AsyncGenerator<PackRecord> {
  if (!body) return;
  const { read, close } = byteReader(body);
  const dit = loadDit();

  try {
    for (;;) {
      const header = await read(PACK_HEADER_BYTES);
      if (header.length === 0) return;
      if (header.length < PACK_HEADER_BYTES) throw truncated();

      const { hash, kind, validKind, length } = dit.decodePackHeader(header);

      if (length > MAX_OBJECT_BYTES) throw tooLarge();
      if (!validKind) {
        throw new HTTPException(400, {
          message: `Object ${hash} has an unknown kind: ${kind}`,
        });
      }

      const frame = await read(length);
      if (frame.length < length) throw truncated();

      const verifiedFrame = await verifyFrame(hash, kind, frame);

      yield { hash, kind: kind as ObjectKindValue, frame: verifiedFrame };
    }
  } finally {
    await close();
  }
}
