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
