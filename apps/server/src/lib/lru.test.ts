import { describe, expect, it } from "bun:test";
import { resolveSaveState } from "../db/queries/commits.js";
import { LruCache, LruSet } from "./lru.js";
import { nullsToUndefined } from "./utils.js";

describe("LruCache and LruSet", () => {
  it("evicts least-recently-used keys and refreshes recency on get() and set()", () => {
    const cache = new LruCache<string, number>(2);
    cache.set("a", 1);
    cache.set("b", 2);
    expect(cache.size).toBe(2);

    // Reading "a" refreshes it so "b" is evicted next.
    expect(cache.get("a")).toBe(1);
    cache.set("c", 3);
    expect(cache.get("b")).toBeUndefined();
    expect(cache.get("a")).toBe(1);
    expect(cache.get("c")).toBe(3);

    cache.clear();
    expect(cache.size).toBe(0);
  });

  it("bounds LruSet capacity and refreshes recency on has() and add()", () => {
    const set = new LruSet<string>(2);
    set.add("first");
    set.add("second");
    expect(set.has("first")).toBe(true);

    set.add("third");
    expect(set.has("second")).toBe(false);
    expect(set.has("first")).toBe(true);
    expect(set.has("third")).toBe(true);
    expect(set.size).toBe(2);
  });
});

describe("nullsToUndefined", () => {
  it("returns a new object without mutating the input and handles null-prototype objects", () => {
    const original = { a: 1, b: null as string | null, c: "ok" };
    const converted = nullsToUndefined(original);

    expect(converted).not.toBe(original);
    expect(converted).toEqual({ a: 1, b: undefined, c: "ok" });
    expect(original.b).toBeNull();

    const nullProto = Object.assign(
      Object.create(null) as Record<string, unknown>,
      {
        x: null,
        y: 42,
      }
    );
    const convertedNullProto = nullsToUndefined(nullProto);
    expect(convertedNullProto).toEqual({ x: undefined, y: 42 });
    expect(nullProto.x).toBeNull();
  });
});

describe("resolveSaveState ref parsing", () => {
  it("rejects malformed, non-positive, and int4-overflow state refs before querying Postgres", async () => {
    for (const bad of [
      "",
      "commit:",
      "commit:0",
      "commit:-1",
      "commit:1abc",
      "commit:01",
      "commit:2147483648",
      "save:0",
      "save:999999999999",
      "branch:1",
    ]) {
      expect(await resolveSaveState(1, bad)).toBeNull();
    }
  });
});
