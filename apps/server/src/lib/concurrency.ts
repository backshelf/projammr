/** Bounded concurrency cap for object-store reads and prefetches. */
export const OBJECT_READ_CONCURRENCY = 16;

/**
 * Maps `items` through `fn` with at most `concurrency` promises in flight at
 * once, preserving input order. Bounds filesystem and object-store fan-outs
 * during startup discovery and project audits.
 */
export async function mapConcurrent<T, R>(
  items: readonly T[],
  concurrency: number,
  fn: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) return [];
  const limit = Math.max(1, Math.min(concurrency, items.length));
  const results = new Array<R>(items.length);
  let next = 0;

  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index]!, index);
    }
  };

  await Promise.all(Array.from({ length: limit }, worker));
  return results;
}

/**
 * Prefetches `items` through `fn` with a bounded sliding window of at most
 * `windowSize` in-flight promises, yielding results in exact input order.
 * Stops starting new prefetches and suppresses unhandled rejections on queued
 * promises if the consumer breaks early or a read fails mid-stream.
 */
export async function* prefetchStream<T, R>(
  items: readonly T[],
  windowSize: number,
  fn: (item: T, index: number) => Promise<R>
): AsyncGenerator<R> {
  if (items.length === 0) return;
  const limit = Math.max(1, Math.min(windowSize, items.length));
  const queue: Promise<R>[] = [];
  let next = 0;

  const start = (index: number): Promise<R> => {
    let promise: Promise<R>;
    try {
      promise = Promise.resolve(fn(items[index]!, index));
    } catch (error) {
      promise = Promise.reject(error);
    }
    // Attach a rejection sink so queued promises that reject before being
    // awaited — or after an early abort or earlier error — never emit an
    // unhandledRejection event.
    promise.catch(() => {});
    return promise;
  };

  const enqueueNext = () => {
    if (next < items.length) {
      queue.push(start(next++));
    }
  };

  while (queue.length < limit && next < items.length) {
    enqueueNext();
  }

  try {
    while (queue.length > 0) {
      const value = await queue.shift()!;
      yield value;
      enqueueNext();
    }
  } finally {
    queue.length = 0;
  }
}

/**
 * Consumes `source` while prefetching one item ahead whenever `shouldPrefetch`
 * returns true for the current item. Suppresses unhandled rejections on the
 * prefetched step and closes the iterator in `finally` if `onItem` throws.
 */
export async function forEachPrefetched<T>(
  source: AsyncIterable<T>,
  shouldPrefetch: (current: T) => boolean,
  onItem: (item: T) => Promise<void>
): Promise<void> {
  const iterator = source[Symbol.asyncIterator]();
  let done = false;

  const pullNext = (): Promise<IteratorResult<T>> => {
    const promise = iterator.next();
    promise.catch(() => {});
    return promise;
  };

  try {
    let pending: Promise<IteratorResult<T>> | null = pullNext();
    for (;;) {
      const step = await pending;
      pending = null;
      if (step.done) {
        done = true;
        break;
      }
      const item = step.value;
      if (shouldPrefetch(item)) {
        pending = pullNext();
      }
      await onItem(item);
      if (pending === null) {
        pending = pullNext();
      }
    }
  } finally {
    if (!done && iterator.return) {
      await iterator.return().catch(() => {});
    }
  }
}
