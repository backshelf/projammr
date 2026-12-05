/**
 * Bounded in-memory LRU cache backed by `Map` insertion order: touching on
 * `get` and `set` keeps the oldest key at the front so eviction is O(1).
 */
export class LruCache<K, V> {
  readonly #entries = new Map<K, V>();
  readonly #capacity: number;

  constructor(capacity: number) {
    this.#capacity = Math.max(1, capacity);
  }

  get(key: K): V | undefined {
    if (!this.#entries.has(key)) return undefined;
    const value = this.#entries.get(key) as V;
    this.#entries.delete(key);
    this.#entries.set(key, value);
    return value;
  }

  set(key: K, value: V): void {
    this.#entries.delete(key);
    this.#entries.set(key, value);
    if (this.#entries.size <= this.#capacity) return;
    const oldest = this.#entries.keys().next().value as K;
    this.#entries.delete(oldest);
  }

  clear(): void {
    this.#entries.clear();
  }

  get size(): number {
    return this.#entries.size;
  }
}

/**
 * A bounded set that forgets its least recently touched member once full,
 * for the "log this once, but don't grow forever" shape — a refused CORS
 * origin, say. Both `has` and `add` count as a touch, so a value that keeps
 * recurring survives eviction even though it is never re-added.
 */
export class LruSet<T> {
  readonly #cache: LruCache<T, true>;

  constructor(capacity: number) {
    this.#cache = new LruCache<T, true>(capacity);
  }

  has(value: T): boolean {
    return this.#cache.get(value) === true;
  }

  add(value: T): void {
    this.#cache.set(value, true);
  }

  get size(): number {
    return this.#cache.size;
  }
}
