import { createHash } from "node:crypto";
import { gzipSync, zstdDecompressSync } from "node:zlib";
import { DitError, loadDit } from "@backshelf/dit-wasm/wasm";
import type {
  DitWorkerError,
  DitWorkerRequest,
  DitWorkerResponse,
  PackVerifyErrorCode,
} from "./dit-worker-client.js";
import { readZstdFrame } from "./zstd-frame.js";

const workerSelf = globalThis as unknown as Worker;

function toOwnedArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  if (
    bytes.buffer instanceof ArrayBuffer &&
    bytes.byteOffset === 0 &&
    bytes.byteLength === bytes.buffer.byteLength
  ) {
    return bytes.buffer;
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function verifyPackRecord(
  hash: string,
  objectKind: number,
  frame: Uint8Array,
  maxObjectBytes: number
): PackVerifyErrorCode | null {
  const info = readZstdFrame(frame);
  if (!info) return "not_one_frame";
  if (info.contentSize !== null && info.contentSize > maxObjectBytes) {
    return "too_large";
  }

  let content: Uint8Array;
  try {
    content = zstdDecompressSync(frame, { maxOutputLength: maxObjectBytes });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ERR_BUFFER_TOO_LARGE") {
      return "too_large";
    }
    return "not_one_frame";
  }

  if (info.contentSize !== null && content.length !== info.contentSize) {
    return "not_one_frame";
  }
  if (content[0] !== objectKind) {
    return "kind_mismatch";
  }
  if (createHash("sha256").update(content).digest("hex") !== hash) {
    return "hash_mismatch";
  }
  return null;
}

function serializeError(error: unknown): DitWorkerError {
  if (error instanceof DitError) {
    return { kind: "dit", code: error.code, message: error.message };
  }
  if (error instanceof RangeError) {
    return { kind: "range", message: error.message };
  }
  return {
    kind: "generic",
    message: error instanceof Error ? error.message : String(error),
  };
}

workerSelf.addEventListener("message", (event: MessageEvent) => {
  const request = event.data as DitWorkerRequest;

  try {
    if (request.kind === "deepDiff") {
      const diff = loadDit().deepDiff(
        request.daw,
        new Uint8Array(request.pack),
        request.fromTree,
        request.toTree,
        request.options
      );
      workerSelf.postMessage({
        id: request.id,
        ok: true,
        kind: "deepDiff",
        diff,
      } satisfies DitWorkerResponse);
      return;
    }

    if (request.kind === "arrangement") {
      const arrangement = loadDit().arrangement(
        request.daw,
        new Uint8Array(request.pack),
        request.tree,
        request.options
      );
      workerSelf.postMessage({
        id: request.id,
        ok: true,
        kind: "arrangement",
        arrangement,
      } satisfies DitWorkerResponse);
      return;
    }

    if (request.kind === "materialise") {
      const xml = loadDit().materialise(
        request.daw,
        new Uint8Array(request.pack),
        request.tree,
        request.side
      );
      const bytes = toOwnedArrayBuffer(request.gzip ? gzipSync(xml) : xml);
      workerSelf.postMessage(
        {
          id: request.id,
          ok: true,
          kind: "materialise",
          bytes,
        } satisfies DitWorkerResponse,
        [bytes]
      );
      return;
    }

    if (request.kind === "verifyPackRecord") {
      const frameBytes = new Uint8Array(request.frame);
      const failure = verifyPackRecord(
        request.hash,
        request.objectKind,
        frameBytes,
        request.maxObjectBytes
      );
      if (failure !== null) {
        workerSelf.postMessage({
          id: request.id,
          ok: false,
          error: { kind: "pack", code: failure },
        } satisfies DitWorkerResponse);
        return;
      }
      workerSelf.postMessage(
        {
          id: request.id,
          ok: true,
          kind: "verifyPackRecord",
          frame: request.frame,
        } satisfies DitWorkerResponse,
        [request.frame]
      );
      return;
    }

    if (request.kind === "verifyPackBatch") {
      const verified: ArrayBuffer[] = [];
      for (let index = 0; index < request.items.length; index++) {
        const item = request.items[index]!;
        const failure = verifyPackRecord(
          item.hash,
          item.objectKind,
          new Uint8Array(item.frame),
          request.maxObjectBytes
        );
        if (failure !== null) {
          workerSelf.postMessage(
            {
              id: request.id,
              ok: true,
              kind: "verifyPackBatch",
              frames: verified,
              failure: { index, code: failure },
            } satisfies DitWorkerResponse,
            verified
          );
          return;
        }
        verified.push(item.frame);
      }
      workerSelf.postMessage(
        {
          id: request.id,
          ok: true,
          kind: "verifyPackBatch",
          frames: verified,
        } satisfies DitWorkerResponse,
        verified
      );
      return;
    }
  } catch (error) {
    workerSelf.postMessage({
      id: request.id,
      ok: false,
      error: serializeError(error),
    } satisfies DitWorkerResponse);
  }
});
