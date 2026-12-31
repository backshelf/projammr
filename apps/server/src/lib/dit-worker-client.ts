import { existsSync } from "node:fs";
import { availableParallelism } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  type Arrangement,
  type ArrangementOptions,
  type Daw,
  type DeepDiff,
  type DeepDiffOptions,
  DitError,
} from "@backshelf/dit-wasm/wasm";

/** Default idle lifetime before an unused dit worker is retired to reclaim memory. */
const DEFAULT_IDLE_TIMEOUT_MS = 60_000;

/**
 * Failure codes reported by the worker during pack record verification so
 * `object-pack.ts` can map each failure to its exact HTTP status and message.
 */
export type PackVerifyErrorCode =
  "not_one_frame" | "too_large" | "kind_mismatch" | "hash_mismatch";

/** Typed error thrown when a pack record fails verification in the dit worker. */
export class PackVerifyError extends Error {
  readonly code: PackVerifyErrorCode;

  constructor(code: PackVerifyErrorCode) {
    super(`pack record verification failed: ${code}`);
    this.name = "PackVerifyError";
    this.code = code;
  }
}

export type DitWorkerError =
  | { kind: "dit"; code: number; message: string }
  | { kind: "range"; message: string }
  | { kind: "pack"; code: PackVerifyErrorCode }
  | { kind: "generic"; message: string };

export interface VerifyPackBatchItem {
  hash: string;
  objectKind: number;
  frame: Uint8Array;
}

export interface VerifyPackBatchResult {
  frames: Uint8Array[];
  failure?: { index: number; code: PackVerifyErrorCode };
}

export type DitWorkerRequest =
  | {
      id: number;
      kind: "deepDiff";
      daw: Daw;
      pack: ArrayBuffer;
      fromTree: Uint8Array;
      toTree: Uint8Array;
      options?: DeepDiffOptions;
    }
  | {
      id: number;
      kind: "arrangement";
      daw: Daw;
      pack: ArrayBuffer;
      tree: Uint8Array;
      options?: ArrangementOptions;
    }
  | {
      id: number;
      kind: "materialise";
      daw: Daw;
      pack: ArrayBuffer;
      tree: Uint8Array;
      side: Uint8Array;
      gzip: boolean;
    }
  | {
      id: number;
      kind: "verifyPackRecord";
      hash: string;
      objectKind: number;
      frame: ArrayBuffer;
      maxObjectBytes: number;
    }
  | {
      id: number;
      kind: "verifyPackBatch";
      items: Array<{
        hash: string;
        objectKind: number;
        frame: ArrayBuffer;
      }>;
      maxObjectBytes: number;
    };

export type DitWorkerResponse =
  | { id: number; ok: true; kind: "deepDiff"; diff: DeepDiff }
  | { id: number; ok: true; kind: "arrangement"; arrangement: Arrangement }
  | { id: number; ok: true; kind: "materialise"; bytes: ArrayBuffer }
  | { id: number; ok: true; kind: "verifyPackRecord"; frame: ArrayBuffer }
  | {
      id: number;
      ok: true;
      kind: "verifyPackBatch";
      frames: ArrayBuffer[];
      failure?: { index: number; code: PackVerifyErrorCode };
    }
  | { id: number; ok: false; error: DitWorkerError };

export interface DitWorkerCallOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface DitWorkerPoolOptions {
  /** Maximum concurrent worker threads. Defaults to `clamp(cpus - 1, 1, 2)`. */
  maxWorkers?: number;
  /** Milliseconds an idle worker stays warm before retirement (`0` disables). */
  idleTimeoutMs?: number;
  /** Override worker entrypoint path (used by tests). */
  workerPath?: string;
}

interface QueuedJob {
  id: number;
  request: DitWorkerRequest;
  transfers: Transferable[];
  resolve: (response: DitWorkerResponse) => void;
  reject: (error: unknown) => void;
  signal?: AbortSignal;
  onAbort?: () => void;
  timeoutTimer?: ReturnType<typeof setTimeout>;
  settled: boolean;
  slot: WorkerSlot | null;
}

/** Bun extends Web `Worker` with `unref()` so idle workers do not hold the process open. */
interface BunWorker extends Worker {
  unref?: () => void;
}

interface WorkerSlot {
  worker: BunWorker;
  active: QueuedJob | null;
  idleTimer: ReturnType<typeof setTimeout> | null;
  dead: boolean;
}

function resolveWorkerPath(): string {
  const candidates = [
    fileURLToPath(new URL("./dit-worker.ts", import.meta.url)),
    fileURLToPath(new URL("./dit-worker.js", import.meta.url)),
    fileURLToPath(new URL("./lib/dit-worker.js", import.meta.url)),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error("dit-worker entrypoint not found");
}

function defaultMaxWorkers(): number {
  return Math.max(1, Math.min(2, availableParallelism() - 1));
}

/**
 * Returns an owned exact-length `ArrayBuffer` safe to transfer to a worker.
 * Unpooled `Uint8Array` views transfer zero-copy; pooled `Buffer` slices or
 * subarrays are copied so transferring never detaches a shared slab.
 */
function toTransferableBuffer(bytes: Uint8Array): ArrayBuffer {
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

function abortError(signal: AbortSignal): unknown {
  if (signal.reason !== undefined) return signal.reason;
  return new DOMException("dit worker operation aborted", "AbortError");
}

function reconstructError(error: DitWorkerError): Error {
  switch (error.kind) {
    case "dit": {
      const reconstructed = new DitError(error.code, "dit");
      reconstructed.message = error.message;
      return reconstructed;
    }
    case "range":
      return new RangeError(error.message);
    case "pack":
      return new PackVerifyError(error.code);
    case "generic":
      return new Error(error.message);
  }
}

/**
 * Bounded pool of Bun `Worker` threads for CPU-bound dit operations (WASM
 * `deepDiff` / `materialise`, gzip, and pack record zstd decompression +
 * SHA-256 verification).
 *
 * Each worker processes one job at a time so timeouts, aborts, and unexpected
 * crashes remain isolated to a single request and never wedge subsequent work.
 * Idle workers are `unref()`'d so the pool never blocks process or test exit.
 */
export class DitWorkerPool {
  private readonly maxWorkers: number;
  private readonly idleTimeoutMs: number;
  private readonly workerPathOverride?: string;
  private resolvedWorkerUrl: string | null = null;
  private closed = false;
  private nextId = 1;
  private activeJobs = 0;
  private keepAliveTimer: ReturnType<typeof setInterval> | null = null;
  private readonly slots = new Set<WorkerSlot>();
  private readonly queue: QueuedJob[] = [];

  constructor(options: DitWorkerPoolOptions = {}) {
    this.maxWorkers = Math.max(1, options.maxWorkers ?? defaultMaxWorkers());
    this.idleTimeoutMs = options.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS;
    this.workerPathOverride = options.workerPath;
  }

  /** Maximum number of concurrent worker threads this pool will spawn. */
  get concurrency(): number {
    return this.maxWorkers;
  }

  private getWorkerUrl(): string {
    if (this.resolvedWorkerUrl) return this.resolvedWorkerUrl;
    const path = this.workerPathOverride ?? resolveWorkerPath();
    this.resolvedWorkerUrl = pathToFileURL(path).href;
    return this.resolvedWorkerUrl;
  }

  private run(
    buildRequest: (id: number) => {
      request: DitWorkerRequest;
      transfers: Transferable[];
    },
    callOptions?: DitWorkerCallOptions
  ): Promise<DitWorkerResponse> {
    if (this.closed) {
      return Promise.reject(new Error("dit worker pool is closed"));
    }
    if (callOptions?.signal?.aborted) {
      return Promise.reject(abortError(callOptions.signal));
    }

    const id = this.nextId++;
    const { request, transfers } = buildRequest(id);

    return new Promise<DitWorkerResponse>((resolve, reject) => {
      const job: QueuedJob = {
        id,
        request,
        transfers,
        resolve,
        reject,
        signal: callOptions?.signal,
        settled: false,
        slot: null,
      };

      const cancel = (reason: unknown) => {
        if (job.settled) return;
        job.settled = true;
        this.cleanupJob(job);

        if (job.slot === null) {
          const idx = this.queue.indexOf(job);
          if (idx !== -1) this.queue.splice(idx, 1);
          job.reject(reason);
          return;
        }

        // The active worker is blocked in synchronous CPU work, so terminate
        // it to cancel promptly and spawn a fresh worker for queued requests.
        const slot = job.slot;
        slot.active = null;
        job.slot = null;
        this.releaseActiveJob();
        this.killSlot(slot);
        job.reject(reason);
        this.pump();
      };

      if (callOptions?.signal) {
        job.onAbort = () => cancel(abortError(callOptions.signal!));
        callOptions.signal.addEventListener("abort", job.onAbort, {
          once: true,
        });
      }

      if (callOptions?.timeoutMs !== undefined) {
        job.timeoutTimer = setTimeout(() => {
          cancel(
            new DOMException(
              `dit worker operation timed out after ${callOptions.timeoutMs}ms`,
              "TimeoutError"
            )
          );
        }, callOptions.timeoutMs);
        job.timeoutTimer.unref();
      }

      this.queue.push(job);
      this.pump();
    });
  }

  private retainActiveJob(): void {
    this.activeJobs += 1;
    if (this.keepAliveTimer === null) {
      // Hold the event loop alive while a job runs on an unref'd worker;
      // toggling worker.ref()/unref() per message hits a Bun Windows race.
      this.keepAliveTimer = setInterval(() => {}, 2 ** 30);
    }
  }

  private releaseActiveJob(): void {
    this.activeJobs = Math.max(0, this.activeJobs - 1);
    if (this.activeJobs === 0 && this.keepAliveTimer !== null) {
      clearInterval(this.keepAliveTimer);
      this.keepAliveTimer = null;
    }
  }

  private cleanupJob(job: QueuedJob): void {
    if (job.timeoutTimer !== undefined) {
      clearTimeout(job.timeoutTimer);
      job.timeoutTimer = undefined;
    }
    if (job.signal && job.onAbort) {
      job.signal.removeEventListener("abort", job.onAbort);
      job.onAbort = undefined;
    }
  }

  private spawnSlot(): WorkerSlot {
    const worker: BunWorker = new Worker(this.getWorkerUrl());
    worker.unref?.();

    const slot: WorkerSlot = {
      worker,
      active: null,
      idleTimer: null,
      dead: false,
    };
    this.slots.add(slot);

    worker.addEventListener("message", (event: MessageEvent) => {
      if (slot.dead) return;
      const response = event.data as DitWorkerResponse;
      const job = slot.active;
      if (!job || job.id !== response.id) return;

      slot.active = null;
      job.slot = null;

      if (!job.settled) {
        job.settled = true;
        this.cleanupJob(job);
        // Settle on a timer tick: Bun's `bun:test` `.resolves`/`.rejects`
        // matchers can miss wakeups settled directly inside Worker `message`
        // callbacks (oven-sh/bun#31462, #43819).
        setTimeout(() => {
          this.releaseActiveJob();
          job.resolve(response);
        }, 0);
      } else {
        this.releaseActiveJob();
      }

      if (this.queue.length > 0 && !this.closed) {
        this.pump();
      } else {
        this.armIdleTimer(slot);
      }
    });

    worker.addEventListener("error", (event: ErrorEvent) => {
      event.preventDefault();
      const message = event.message?.trim() || "dit worker crashed";
      this.failSlot(slot, new Error(message));
    });

    worker.addEventListener("messageerror", () => {
      this.failSlot(
        slot,
        new Error("dit worker message deserialization failed")
      );
    });

    worker.addEventListener("close", (event: Event) => {
      const code = "code" in event ? (event as CloseEvent).code : 0;
      this.failSlot(
        slot,
        new Error(`dit worker exited unexpectedly (${code})`)
      );
    });

    return slot;
  }

  private armIdleTimer(slot: WorkerSlot): void {
    if (slot.dead || slot.active !== null || this.idleTimeoutMs <= 0) return;
    if (slot.idleTimer !== null) clearTimeout(slot.idleTimer);
    slot.idleTimer = setTimeout(() => {
      slot.idleTimer = null;
      if (!slot.dead && slot.active === null) {
        this.killSlot(slot);
      }
    }, this.idleTimeoutMs);
    slot.idleTimer.unref();
  }

  private killSlot(slot: WorkerSlot): void {
    if (slot.dead) return;
    slot.dead = true;
    if (slot.idleTimer !== null) {
      clearTimeout(slot.idleTimer);
      slot.idleTimer = null;
    }
    this.slots.delete(slot);
    try {
      slot.worker.unref?.();
      slot.worker.terminate();
    } catch {
      // Worker may already be terminated.
    }
  }

  private failSlot(slot: WorkerSlot, error: unknown): void {
    if (slot.dead) return;
    const job = slot.active;
    slot.active = null;
    if (job) this.releaseActiveJob();
    this.killSlot(slot);

    if (job && !job.settled) {
      job.slot = null;
      job.settled = true;
      this.cleanupJob(job);
      job.reject(error);
    }

    if (!this.closed) {
      this.pump();
    }
  }

  private pump(): void {
    while (!this.closed && this.queue.length > 0) {
      let slot: WorkerSlot | undefined;
      for (const candidate of this.slots) {
        if (!candidate.dead && candidate.active === null) {
          slot = candidate;
          break;
        }
      }
      if (!slot) {
        if (this.slots.size >= this.maxWorkers) break;
        slot = this.spawnSlot();
      }

      const job = this.queue.shift()!;
      if (job.settled) continue;

      if (slot.idleTimer !== null) {
        clearTimeout(slot.idleTimer);
        slot.idleTimer = null;
      }

      slot.active = job;
      job.slot = slot;
      this.retainActiveJob();

      try {
        slot.worker.postMessage(job.request, job.transfers);
      } catch (error) {
        this.failSlot(slot, error);
      }
    }
  }

  /**
   * Computes a structured `DeepDiff` in a worker thread. Transfers `pack`'s
   * backing `ArrayBuffer` when unpooled and owned; callers must not read `pack`
   * afterwards.
   */
  async deepDiff(
    daw: Daw,
    pack: Uint8Array,
    fromTree: Uint8Array,
    toTree: Uint8Array,
    options?: DeepDiffOptions,
    callOptions?: DitWorkerCallOptions
  ): Promise<DeepDiff> {
    const response = await this.run((id) => {
      const packBuffer = toTransferableBuffer(pack);
      return {
        request: {
          id,
          kind: "deepDiff",
          daw,
          pack: packBuffer,
          fromTree,
          toTree,
          options,
        },
        transfers: [packBuffer],
      };
    }, callOptions);

    if (!response.ok) throw reconstructError(response.error);
    if (response.kind !== "deepDiff") {
      throw new Error(`unexpected dit worker response kind: ${response.kind}`);
    }
    return response.diff;
  }

  /**
   * Reads one save's `Arrangement` in a worker thread. Transfers `pack` as
   * `deepDiff` does.
   */
  async arrangement(
    daw: Daw,
    pack: Uint8Array,
    tree: Uint8Array,
    options?: ArrangementOptions,
    callOptions?: DitWorkerCallOptions
  ): Promise<Arrangement> {
    const response = await this.run((id) => {
      const packBuffer = toTransferableBuffer(pack);
      return {
        request: {
          id,
          kind: "arrangement",
          daw,
          pack: packBuffer,
          tree,
          options,
        },
        transfers: [packBuffer],
      };
    }, callOptions);

    if (!response.ok) throw reconstructError(response.error);
    if (response.kind !== "arrangement") {
      throw new Error(`unexpected dit worker response kind: ${response.kind}`);
    }
    return response.arrangement;
  }

  /**
   * Materialises a save's XML (and optionally gzips it) in a worker thread.
   * Transfers `pack`'s backing `ArrayBuffer` when unpooled and owned; callers
   * must not read `pack` afterwards.
   */
  async materialise(
    daw: Daw,
    pack: Uint8Array,
    tree: Uint8Array,
    side: Uint8Array,
    options?: DitWorkerCallOptions & { gzip?: boolean }
  ): Promise<Uint8Array> {
    const gzip = options?.gzip ?? false;
    const response = await this.run((id) => {
      const packBuffer = toTransferableBuffer(pack);
      return {
        request: {
          id,
          kind: "materialise",
          daw,
          pack: packBuffer,
          tree,
          side,
          gzip,
        },
        transfers: [packBuffer],
      };
    }, options);

    if (!response.ok) throw reconstructError(response.error);
    if (response.kind !== "materialise") {
      throw new Error(`unexpected dit worker response kind: ${response.kind}`);
    }
    return new Uint8Array(response.bytes);
  }

  /**
   * Verifies one pack record's zstd frame, size bound, leading kind byte, and
   * SHA-256 content hash in a worker thread. Transfers `frame` into the worker
   * and returns the verified frame back zero-copy on success.
   */
  async verifyPackRecord(
    hash: string,
    objectKind: number,
    frame: Uint8Array,
    maxObjectBytes: number,
    callOptions?: DitWorkerCallOptions
  ): Promise<Uint8Array> {
    const response = await this.run((id) => {
      const frameBuffer = toTransferableBuffer(frame);
      return {
        request: {
          id,
          kind: "verifyPackRecord",
          hash,
          objectKind,
          frame: frameBuffer,
          maxObjectBytes,
        },
        transfers: [frameBuffer],
      };
    }, callOptions);

    if (!response.ok) throw reconstructError(response.error);
    if (response.kind !== "verifyPackRecord") {
      throw new Error(`unexpected dit worker response kind: ${response.kind}`);
    }
    return new Uint8Array(response.frame);
  }

  /**
   * Verifies a batch of pack records in a single worker round-trip. Transfers
   * all frame buffers zero-copy into the worker and stops at the first invalid
   * record, returning all preceding verified frames alongside the failing
   * index and error code so partial-accept semantics stay exact.
   */
  async verifyPackBatch(
    items: readonly VerifyPackBatchItem[],
    maxObjectBytes: number,
    callOptions?: DitWorkerCallOptions
  ): Promise<VerifyPackBatchResult> {
    if (items.length === 0) return { frames: [] };
    const response = await this.run((id) => {
      const seenBuffers = new Set<ArrayBuffer>();
      const wireItems: Array<{
        hash: string;
        objectKind: number;
        frame: ArrayBuffer;
      }> = [];
      const transfers: Transferable[] = [];
      for (const item of items) {
        let frameBuffer = toTransferableBuffer(item.frame);
        if (seenBuffers.has(frameBuffer)) {
          const copy = new Uint8Array(item.frame.byteLength);
          copy.set(item.frame);
          frameBuffer = copy.buffer;
        }
        seenBuffers.add(frameBuffer);
        wireItems.push({
          hash: item.hash,
          objectKind: item.objectKind,
          frame: frameBuffer,
        });
        transfers.push(frameBuffer);
      }
      return {
        request: {
          id,
          kind: "verifyPackBatch",
          items: wireItems,
          maxObjectBytes,
        },
        transfers,
      };
    }, callOptions);

    if (!response.ok) throw reconstructError(response.error);
    if (response.kind !== "verifyPackBatch") {
      throw new Error(`unexpected dit worker response kind: ${response.kind}`);
    }
    return {
      frames: response.frames.map((frame) => new Uint8Array(frame)),
      failure: response.failure,
    };
  }

  /** Terminates all workers and rejects any pending or queued operations. */
  close(): void {
    this.closed = true;
    const closedError = new Error("dit worker pool closed");

    while (this.queue.length > 0) {
      const job = this.queue.shift()!;
      if (!job.settled) {
        job.settled = true;
        this.cleanupJob(job);
        job.reject(closedError);
      }
    }

    for (const slot of [...this.slots]) {
      const job = slot.active;
      slot.active = null;
      if (job) this.releaseActiveJob();
      this.killSlot(slot);
      if (job && !job.settled) {
        job.slot = null;
        job.settled = true;
        this.cleanupJob(job);
        job.reject(closedError);
      }
    }
    this.activeJobs = 0;
    if (this.keepAliveTimer !== null) {
      clearInterval(this.keepAliveTimer);
      this.keepAliveTimer = null;
    }
  }
}

let sharedPool: DitWorkerPool | undefined;

function getSharedPool(): DitWorkerPool {
  sharedPool ??= new DitWorkerPool();
  return sharedPool;
}

/** Terminates the lazily-created shared dit worker pool, if one is running. */
export function closeSharedPool(): void {
  sharedPool?.close();
  sharedPool = undefined;
}

export function deepDiffInWorker(
  daw: Daw,
  pack: Uint8Array,
  fromTree: Uint8Array,
  toTree: Uint8Array,
  options?: DeepDiffOptions,
  callOptions?: DitWorkerCallOptions
): Promise<DeepDiff> {
  return getSharedPool().deepDiff(
    daw,
    pack,
    fromTree,
    toTree,
    options,
    callOptions
  );
}

export function arrangementInWorker(
  daw: Daw,
  pack: Uint8Array,
  tree: Uint8Array,
  options?: ArrangementOptions
): Promise<Arrangement> {
  return getSharedPool().arrangement(daw, pack, tree, options);
}

export function materialiseInWorker(
  daw: Daw,
  pack: Uint8Array,
  tree: Uint8Array,
  side: Uint8Array,
  options?: DitWorkerCallOptions & { gzip?: boolean }
): Promise<Uint8Array> {
  return getSharedPool().materialise(daw, pack, tree, side, options);
}

export function verifyPackRecordInWorker(
  hash: string,
  objectKind: number,
  frame: Uint8Array,
  maxObjectBytes: number,
  callOptions?: DitWorkerCallOptions
): Promise<Uint8Array> {
  return getSharedPool().verifyPackRecord(
    hash,
    objectKind,
    frame,
    maxObjectBytes,
    callOptions
  );
}

export function verifyPackBatchInWorker(
  items: readonly VerifyPackBatchItem[],
  maxObjectBytes: number,
  callOptions?: DitWorkerCallOptions
): Promise<VerifyPackBatchResult> {
  return getSharedPool().verifyPackBatch(items, maxObjectBytes, callOptions);
}

export function sharedPoolConcurrency(): number {
  return sharedPool?.concurrency ?? defaultMaxWorkers();
}
