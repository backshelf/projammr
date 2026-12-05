import { describe, expect, it } from "bun:test";
import { saveMetaSchema } from "../db/schema/save-schemas.js";
import { LruCache } from "./lru.js";
import { toDitSetMeta } from "./save-diff.js";

describe("LruCache", () => {
  it("evicts the least recently used entry when capacity is exceeded", () => {
    const cache = new LruCache<string, number>(2);
    cache.set("1:2", 12);
    cache.set("2:3", 23);
    expect(cache.size).toBe(2);

    // Touch "1:2" so "2:3" becomes the oldest.
    expect(cache.get("1:2")).toBe(12);

    cache.set("3:4", 34);
    expect(cache.size).toBe(2);
    expect(cache.get("2:3")).toBeUndefined();
    expect(cache.get("1:2")).toBe(12);
    expect(cache.get("3:4")).toBe(34);
  });

  it("refreshes recency and replaces values on repeated set", () => {
    const cache = new LruCache<string, string>(2);
    cache.set("a", "first");
    cache.set("b", "second");
    cache.set("a", "updated");
    cache.set("c", "third");

    expect(cache.size).toBe(2);
    expect(cache.get("a")).toBe("updated");
    expect(cache.get("b")).toBeUndefined();
    expect(cache.get("c")).toBe("third");

    cache.clear();
    expect(cache.size).toBe(0);
    expect(cache.get("a")).toBeUndefined();
  });
});

describe("saveMetaSchema and toDitSetMeta", () => {
  it("preserves blobDigests through saveMetaSchema and forwards them to SetMeta", () => {
    const raw = {
      tempo: "120",
      timeSignature: "4/4",
      rootNote: "C",
      scale: "minor",
      tracksCount: 4,
      scenesCount: 2,
      dawVersion: "12.0",
      structure: null,
      samplePaths: null,
      blobDigests: {
        "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa":
          "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      },
    };
    const parsed = saveMetaSchema.parse(raw);
    expect(parsed.blobDigests).toEqual(raw.blobDigests);
    expect(toDitSetMeta(parsed)?.blobDigests).toEqual(raw.blobDigests);
  });
});
