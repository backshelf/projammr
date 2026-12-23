import { type Dit, ObjectKind, loadDit } from "@backshelf/dit-wasm/wasm";
import { inArray } from "drizzle-orm";
import { db } from "../db/index.js";
import { objects } from "../db/schema/objects.js";
import { chunk } from "./chunk.js";
import { OBJECT_READ_CONCURRENCY, prefetchStream } from "./concurrency.js";
import { storedBody } from "./object-body.js";
import { objectKey, storedFileExists } from "./storage.js";
import { runWithConcurrency } from "./storage/types.js";

/**
 * The ids a push names as a commit's sample objects, with the chunks of every
 * Chunked one among them: a chunk is a Blob the repo holds on its own, and the
 * retention sweep keeps only what a link names. An object the hub lacks, or a
 * Chunked file that cannot be read, adds nothing; the caller keeps the ids it
 * was given.
 */
export async function withChunks(hashes: string[]): Promise<string[]> {
  const all = new Set(hashes);
  let dit: Dit | undefined;
  for (const batch of chunk(hashes, 5_000)) {
    const rows = await db
      .select({ hash: objects.hash, kind: objects.kind })
      .from(objects)
      .where(inArray(objects.hash, batch));
    const chunkedRows = rows.filter((row) => row.kind === ObjectKind.Chunked);
    await runWithConcurrency(
      chunkedRows,
      OBJECT_READ_CONCURRENCY,
      async (row) => {
        try {
          const body = await storedBody(row.hash, row.kind);
          dit ??= loadDit();
          for (const id of dit.decodeChunked(body)) {
            all.add(id);
          }
        } catch {
          // The unreadable file is reported when a download reads it.
        }
      }
    );
  }
  return [...all];
}

/**
 * The Blob objects a sample's bytes are the concatenation of: a Blob is its
 * own one leaf, a Chunked object names its chunks in order. Throws when a
 * Chunked file is missing or malformed.
 */
export async function sampleLeaves(
  hash: string,
  kind: number
): Promise<string[]> {
  if (kind === ObjectKind.Blob) return [hash];
  if (kind !== ObjectKind.Chunked) {
    throw new Error(`object ${hash} is not a sample`);
  }
  return loadDit().decodeChunked(await storedBody(hash, kind));
}

/**
 * Whether every leaf's stored object is present. Bounded-concurrency existence
 * checks (no open file descriptors), stopping early on the first missing leaf:
 * a download checks this before its first byte, since bytes sent cannot be
 * taken back.
 */
export async function leavesPresent(leaves: string[]): Promise<boolean> {
  let present = true;
  await runWithConcurrency(leaves, OBJECT_READ_CONCURRENCY, async (leaf) => {
    if (!present) return;
    if (!(await storedFileExists(objectKey(leaf)))) {
      present = false;
    }
  });
  return present;
}

/**
 * A sample's bytes, prefetched with a bounded sliding window and yielded in
 * exact leaf order. A leaf that has vanished or fails to decode since the check
 * throws, which ends the response it is part of.
 */
export async function* sampleBytes(
  leaves: string[]
): AsyncGenerator<Uint8Array> {
  yield* prefetchStream(leaves, OBJECT_READ_CONCURRENCY, (leaf) =>
    storedBody(leaf, ObjectKind.Blob)
  );
}
