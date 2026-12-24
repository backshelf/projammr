import {
  type ObjectKindValue,
  PACK_HEADER_BYTES,
  loadDit,
} from "@backshelf/dit-wasm/wasm";
import { HTTPException } from "hono/http-exception";
import { byteReader } from "./byte-reader.js";
import {
  type DitWorkerCallOptions,
  type PackVerifyErrorCode,
  type VerifyPackBatchItem,
  type VerifyPackBatchResult,
  sharedPoolConcurrency,
  verifyPackBatchInWorker,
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
 * before or after it, because it is stored as sent. Records are grouped into
 * bounded batches, verified concurrently across dit workers in a sliding
 * window, and handed on in strict stream order, and the route takes them into
 * the repo in groups. A bad record ends the pack: the records before it, its
 * own group's included, are taken and stay.
 */

/** The most bytes an object may take, as its frame or decompressed. */
const MAX_OBJECT_BYTES = 64 * 1024 * 1024;

/** Maximum records grouped into a single worker verification batch. */
const PACK_VERIFY_BATCH_RECORDS = 32;

/** Maximum frame bytes grouped into a single worker verification batch. */
const PACK_VERIFY_BATCH_BYTES = 8 * 1024 * 1024;

/**
 * Hard frame-byte budget across all in-flight worker verification batches.
 * Together with the commit and prefetch group caps in `acceptObjects`, this
 * keeps buffered upload memory within 32 MiB while still permitting a single
 * object up to {@link MAX_OBJECT_BYTES} to proceed alone.
 */
const PACK_VERIFY_MAX_INFLIGHT_BYTES = 16 * 1024 * 1024;

/** One verified record: its object's hash, kind, and frame as dit sent it. */
export type PackRecord = {
  hash: string;
  kind: ObjectKindValue;
  frame: Uint8Array;
};

interface PackRecordsOptions {
  verifyBatch?: (
    items: readonly VerifyPackBatchItem[],
    maxObjectBytes: number,
    callOptions?: DitWorkerCallOptions
  ) => Promise<VerifyPackBatchResult>;
  batchRecords?: number;
  batchBytes?: number;
  maxInFlightBatches?: number;
  maxInFlightBytes?: number;
}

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
 * Maps a worker verification failure code to the exact HTTP exception for the
 * failing record.
 */
function packVerifyError(
  hash: string,
  kind: number,
  code: PackVerifyErrorCode
): HTTPException {
  switch (code) {
    case "too_large":
      return tooLarge();
    case "not_one_frame":
      return new HTTPException(400, {
        message: `Object ${hash} is not one zstd frame`,
      });
    case "kind_mismatch":
      return new HTTPException(400, {
        message: `Object ${hash} does not start with its kind byte ${kind}`,
      });
    case "hash_mismatch":
      return new HTTPException(400, {
        message: `Object ${hash} does not match its content`,
      });
  }
}

/**
 * The records of the pack `body` carries, each verified before it is yielded:
 * its frame is within the limit and arrived whole, its kind is one dit
 * writes, its frame is exactly one zstd frame, and its id is the hash of its
 * content. Parsed records are batched and verified concurrently across workers
 * within a bounded byte and count window, then yielded in strict stream order.
 * The first record that fails ends the pack with a 400, or a 413 for one over
 * the limit, after all preceding valid records have been yielded. A request
 * with no body is an empty pack.
 */
export async function* packRecords(
  body: ReadableStream<Uint8Array> | null,
  options?: PackRecordsOptions
): AsyncGenerator<PackRecord> {
  if (!body) return;
  const { read, close } = byteReader(body);
  const dit = loadDit();

  const verifyBatch = options?.verifyBatch ?? verifyPackBatchInWorker;
  const batchRecords = Math.max(
    1,
    options?.batchRecords ?? PACK_VERIFY_BATCH_RECORDS
  );
  const batchBytes = Math.max(
    1,
    options?.batchBytes ?? PACK_VERIFY_BATCH_BYTES
  );
  const maxInFlightBatches = Math.max(
    1,
    options?.maxInFlightBatches ?? Math.max(2, sharedPoolConcurrency() * 2)
  );
  const maxInFlightBytes = Math.max(
    1,
    options?.maxInFlightBytes ?? PACK_VERIFY_MAX_INFLIGHT_BYTES
  );

  type RecordMeta = { hash: string; kind: ObjectKindValue };
  type PendingHeader = RecordMeta & { length: number };
  type InFlightBatch = {
    meta: RecordMeta[];
    bytes: number;
    promise: Promise<VerifyPackBatchResult>;
  };

  const inFlight: InFlightBatch[] = [];
  const state: {
    inFlightBytes: number;
    eof: boolean;
    streamError: { error: unknown } | null;
    pendingHeader: PendingHeader | null;
  } = {
    inFlightBytes: 0,
    eof: false,
    streamError: null,
    pendingHeader: null,
  };
  const abortController = new AbortController();

  const dispatchNextBatch = async (): Promise<boolean> => {
    if (state.eof || state.streamError !== null) return false;

    const items: VerifyPackBatchItem[] = [];
    const meta: RecordMeta[] = [];
    let batchSize = 0;

    while (items.length < batchRecords) {
      if (state.pendingHeader === null) {
        let header: Uint8Array;
        try {
          header = await read(PACK_HEADER_BYTES);
        } catch (error) {
          state.streamError = { error };
          break;
        }
        if (header.length === 0) {
          state.eof = true;
          break;
        }
        if (header.length < PACK_HEADER_BYTES) {
          state.streamError = { error: truncated() };
          break;
        }

        const { hash, kind, validKind, length } = dit.decodePackHeader(header);
        if (length > MAX_OBJECT_BYTES) {
          state.streamError = { error: tooLarge() };
          break;
        }
        if (!validKind) {
          state.streamError = {
            error: new HTTPException(400, {
              message: `Object ${hash} has an unknown kind: ${kind}`,
            }),
          };
          break;
        }
        state.pendingHeader = { hash, kind: kind as ObjectKindValue, length };
      }

      if (
        items.length > 0 &&
        batchSize + state.pendingHeader.length > batchBytes
      ) {
        break;
      }
      if (
        (inFlight.length > 0 || items.length > 0) &&
        state.inFlightBytes + batchSize + state.pendingHeader.length >
          maxInFlightBytes
      ) {
        break;
      }

      const current = state.pendingHeader;
      state.pendingHeader = null;

      let frame: Uint8Array;
      try {
        frame = await read(current.length);
      } catch (error) {
        state.streamError = { error };
        break;
      }
      if (frame.length < current.length) {
        state.streamError = { error: truncated() };
        break;
      }

      items.push({ hash: current.hash, objectKind: current.kind, frame });
      meta.push({ hash: current.hash, kind: current.kind });
      batchSize += frame.byteLength;
    }

    if (items.length === 0) return false;

    let promise: Promise<VerifyPackBatchResult>;
    try {
      promise = Promise.resolve(
        verifyBatch(items, MAX_OBJECT_BYTES, { signal: abortController.signal })
      );
    } catch (error) {
      promise = Promise.reject(error);
    }
    // Suppress unhandled rejections if an earlier batch fails or the consumer
    // stops before this queued batch is awaited.
    promise.catch(() => {});

    inFlight.push({ meta, bytes: batchSize, promise });
    state.inFlightBytes += batchSize;
    return true;
  };

  const fillWindow = async (): Promise<void> => {
    while (
      !state.eof &&
      state.streamError === null &&
      inFlight.length < maxInFlightBatches
    ) {
      if (inFlight.length > 0 && state.inFlightBytes >= maxInFlightBytes) break;
      if (
        state.pendingHeader !== null &&
        inFlight.length > 0 &&
        state.inFlightBytes + state.pendingHeader.length > maxInFlightBytes
      ) {
        break;
      }
      const dispatched = await dispatchNextBatch();
      if (!dispatched) break;
    }
  };

  try {
    for (;;) {
      await fillWindow();

      if (inFlight.length === 0) {
        if (state.streamError !== null) throw state.streamError.error;
        if (state.eof) return;
        continue;
      }

      const batch = inFlight.shift()!;
      const result = await batch.promise;
      state.inFlightBytes -= batch.bytes;

      for (let i = 0; i < result.frames.length; i++) {
        const recordMeta = batch.meta[i]!;
        yield {
          hash: recordMeta.hash,
          kind: recordMeta.kind,
          frame: result.frames[i]!,
        };
      }

      if (result.failure) {
        const failing = batch.meta[result.failure.index]!;
        throw packVerifyError(failing.hash, failing.kind, result.failure.code);
      }
    }
  } finally {
    if (inFlight.length > 0) {
      abortController.abort();
      inFlight.length = 0;
    }
    await close();
  }
}
