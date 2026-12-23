import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import {
  isObjectHash,
  listStoredKeys,
  LocalStorageBackend,
  objectKey,
  removeStoredFiles,
  setStorageBackend,
  type StorageBackend,
  storageExtension,
  storeObjects,
  storedFilePath,
} from "./storage.js";

describe("storage path safety", () => {
  it("sanitises upload extensions against traversal, shell injection, and oversize payloads", () => {
    expect(storageExtension("SONG.WAV", "audio/wav")).toBe("wav");
    expect(storageExtension("archive.tar.gz", "application/gzip")).toBe("gz");
    expect(storageExtension("song.wav/../x", "audio/wav")).toBe("wav");
    expect(storageExtension("evil.sh; rm -rf /", "audio/mpeg")).toBe("mpeg");
    expect(storageExtension("x.thisistoolong", "audio/wav")).toBe("wav");
    expect(storageExtension("x", "")).toBe("bin");
    expect(
      storageExtension("noextension", "application/x-some-long-thing")
    ).toBe("bin");
  });

  it("shards object keys by first two hex chars and rejects non-64-lowercase-hex hashes", () => {
    const hash = "ab" + "0".repeat(62);
    expect(objectKey(hash)).toBe(`objects/ab/${hash}`);

    for (const bad of [
      "",
      "ab",
      hash.toUpperCase(),
      `${hash}0`,
      `../${"0".repeat(61)}`,
      "g".repeat(64),
    ]) {
      expect(isObjectHash(bad)).toBe(false);
      expect(() => objectKey(bad)).toThrow();
    }
  });
});

describe("storeObjects", () => {
  const newHash = () =>
    new Bun.CryptoHasher("sha256").update(crypto.randomUUID()).digest("hex");

  const temporariesOf = async (key: string) =>
    (await listStoredKeys()).filter((listed) =>
      listed.startsWith(`${key}.tmp-`)
    );

  it("writes and atomically replaces objects with no leftover temporaries", async () => {
    const hash = newHash();
    const key = objectKey(hash);
    await storeObjects([{ hash, bytes: new Uint8Array([1]) }]);
    try {
      await storeObjects([{ hash, bytes: new Uint8Array([2, 3]) }]);
      expect(await Bun.file(storedFilePath(key)).bytes()).toEqual(
        new Uint8Array([2, 3])
      );
      expect(await temporariesOf(key)).toEqual([]);
      expect(await listStoredKeys()).toContain(key);
    } finally {
      await rm(storedFilePath(key), { force: true });
    }
  });

  it("removes every temporary file when a rename fails after the writes, and rejects malformed hashes before touching disk", async () => {
    await expect(
      storeObjects([{ hash: "../x", bytes: new Uint8Array() }])
    ).rejects.toThrow();

    const [placed, blocked] = [newHash(), newHash()];
    const [placedKey, blockedKey] = [objectKey(placed), objectKey(blocked)];
    await mkdir(storedFilePath(blockedKey), { recursive: true });

    try {
      await expect(
        storeObjects([
          { hash: placed, bytes: new Uint8Array([1]) },
          { hash: blocked, bytes: new Uint8Array([2]) },
        ])
      ).rejects.toThrow();

      expect(await temporariesOf(placedKey)).toEqual([]);
      expect(await temporariesOf(blockedKey)).toEqual([]);
    } finally {
      await rm(storedFilePath(placedKey), { force: true });
      await rm(storedFilePath(blockedKey), { recursive: true, force: true });
    }
  });
});

describe("LocalStorageBackend", () => {
  it("supports putBytes, putFromFile, readStream ranges, withLocalFile, and skips .tmp in listEntries", async () => {
    const root = await mkdtemp(join(tmpdir(), "projammr-local-backend-"));
    const backend = new LocalStorageBackend(root);
    try {
      await backend.putBytes(
        "assets/hello.txt",
        new TextEncoder().encode("abcdefghij")
      );
      expect(await backend.exists("assets/hello.txt")).toBe(true);
      expect(await backend.readBytes("assets/hello.txt")).toEqual(
        new TextEncoder().encode("abcdefghij")
      );

      const ranged = new Uint8Array(
        await new Response(
          backend.readStream("assets/hello.txt", [2, 5])
        ).arrayBuffer()
      );
      expect(new TextDecoder().decode(ranged)).toBe("cdef");

      const staged = join(root, ".tmp", "staged.bin");
      await mkdir(join(root, ".tmp"), { recursive: true });
      await writeFile(staged, new Uint8Array([42, 43, 44]));
      expect((await backend.listEntries()).map((e) => e.key)).toEqual([
        "assets/hello.txt",
      ]);

      await backend.putFromFile("assets/moved.bin", staged);
      expect(await backend.readBytes("assets/moved.bin")).toEqual(
        new Uint8Array([42, 43, 44])
      );
      // putFromFile is non-destructive across both Local and S3 backends so
      // callers own temp-file cleanup uniformly.
      expect(existsSync(staged)).toBe(true);

      const resolved = await backend.withLocalFile(
        "assets/moved.bin",
        async (localPath) => localPath
      );
      expect(resolved).toBe(`${root}/assets/moved.bin`);

      expect(await backend.remove("assets/moved.bin")).toBe(true);
      expect(await backend.exists("assets/moved.bin")).toBe(false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("durably writes large batches in putObjects with bounded concurrency", async () => {
    const root = await mkdtemp(join(tmpdir(), "projammr-local-batch-"));
    const backend = new LocalStorageBackend(root);
    try {
      const batch = Array.from({ length: 48 }, (_, i) => {
        const hex = i.toString(16).padStart(64, "0");
        return {
          key: `objects/${hex.slice(0, 2)}/${hex}`,
          bytes: new TextEncoder().encode(`object-${i}`),
        };
      });
      await backend.putObjects(batch);

      for (const [i, item] of batch.entries()) {
        expect(
          new TextDecoder().decode(await backend.readBytes(item.key))
        ).toBe(`object-${i}`);
      }
      const listed = await backend.listEntries();
      expect(listed).toHaveLength(48);
      expect(listed.some((entry) => entry.key.includes(".tmp-"))).toBe(false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe("removeStoredFiles", () => {
  it("returns an empty array without invoking the backend when given no keys", async () => {
    let removeCalls = 0;
    const mockBackend: StorageBackend = {
      kind: "s3",
      exists: async () => false,
      stat: async () => null,
      readBytes: async () => new Uint8Array(),
      readStream: () => {
        throw new Error("unused");
      },
      putBytes: async () => {},
      putFromFile: async () => {},
      putObjects: async () => {},
      remove: async () => {
        removeCalls++;
        return true;
      },
      listEntries: async () => [],
      withLocalFile: () => {
        throw new Error("unused");
      },
    };

    setStorageBackend(mockBackend);
    try {
      expect(await removeStoredFiles([])).toEqual([]);
      expect(removeCalls).toBe(0);
    } finally {
      setStorageBackend(null);
    }
  });

  it("deletes 32 keys in bounded parallel waves of 16 and returns accurate per-key booleans", async () => {
    const keys = Array.from({ length: 32 }, (_, i) => `assets/file-${i}.wav`);
    const expected = keys.map((_, i) => i % 5 !== 0);

    let inFlight = 0;
    let peakInFlight = 0;
    const started: string[] = [];
    const pending: Array<() => void> = [];

    const mockBackend: StorageBackend = {
      kind: "s3",
      exists: async () => false,
      stat: async () => null,
      readBytes: async () => new Uint8Array(),
      readStream: () => {
        throw new Error("unused");
      },
      putBytes: async () => {},
      putFromFile: async () => {},
      putObjects: async () => {},
      remove: (key) => {
        const index = Number(key.match(/file-(\d+)\.wav$/)?.[1]);
        started.push(key);
        inFlight++;
        peakInFlight = Math.max(peakInFlight, inFlight);
        return new Promise<boolean>((resolve) => {
          pending.push(() => {
            inFlight--;
            resolve(expected[index]!);
          });
        });
      },
      listEntries: async () => [],
      withLocalFile: () => {
        throw new Error("unused");
      },
    };

    setStorageBackend(mockBackend);
    try {
      const done = removeStoredFiles(keys);
      await Promise.resolve();

      // Wave 1: exactly 16 concurrent deletes in flight (proves parallelism
      // and strictly enforces the default cap of 16).
      expect(started).toHaveLength(16);
      expect(inFlight).toBe(16);
      expect(peakInFlight).toBe(16);

      // Release wave 1; wave 2 should immediately fill up to 16 in flight.
      const wave1 = pending.splice(0, 16);
      for (const release of wave1) release();
      await Promise.resolve();
      await Promise.resolve();

      expect(started).toHaveLength(32);
      expect(inFlight).toBe(16);
      expect(peakInFlight).toBe(16);

      const wave2 = pending.splice(0, 16);
      for (const release of wave2) release();

      const results = await done;
      expect(inFlight).toBe(0);
      expect(peakInFlight).toBe(16);
      expect(results).toEqual(expected);
    } finally {
      for (const release of pending) release();
      setStorageBackend(null);
    }
  });
});
