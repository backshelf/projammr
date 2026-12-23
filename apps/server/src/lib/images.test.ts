import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import {
  ensureVariantKey,
  removeVariants,
  renderVariant,
  type VariantFormat,
  variantKey,
  variantKeys,
  type VariantWidth,
  VARIANT_FORMATS,
  VARIANT_WIDTHS,
} from "./images.js";
import {
  LocalStorageBackend,
  setStorageBackend,
  type StorageBackend,
  storedFilePath,
} from "./storage.js";

const variantPath = (
  key: string,
  width: VariantWidth,
  format: VariantFormat = "webp"
) => storedFilePath(variantKey(key, width, format));

const ensureVariant = async (
  key: string,
  width: VariantWidth,
  format: VariantFormat = "webp"
) => storedFilePath(await ensureVariantKey(key, width, format));

const imageKey = () => `images/${crypto.randomUUID()}.png`;

describe("sharp resource caps and storage reading", () => {
  it("reads local storage straight from disk without calling readBytes, and falls back to readBytes for S3", async () => {
    expect(sharp.concurrency()).toBe(1);
    const root = await mkdtemp(join(tmpdir(), "images-local-test-"));
    const key = imageKey();
    const sample = await sharp({
      create: {
        width: 400,
        height: 200,
        channels: 3,
        background: { r: 10, g: 120, b: 220 },
      },
    })
      .png()
      .toBuffer();

    const backend = new LocalStorageBackend(root);
    await backend.putBytes(key, sample);

    let withLocalCalls = 0;
    const localSpy: StorageBackend = {
      kind: "local",
      exists: (k) => backend.exists(k),
      stat: (k) => backend.stat(k),
      readBytes: () => {
        throw new Error("readBytes should not be called for local storage");
      },
      readStream: (k, r) => backend.readStream(k, r),
      putBytes: (k, b) => backend.putBytes(k, b),
      putFromFile: (k, p) => backend.putFromFile(k, p),
      putObjects: (f) => backend.putObjects(f),
      remove: (k) => backend.remove(k),
      listEntries: () => backend.listEntries(),
      withLocalFile: (k, fn) => {
        withLocalCalls++;
        return backend.withLocalFile(k, fn);
      },
    };

    setStorageBackend(localSpy);
    try {
      const rendered = await renderVariant(key, 64, "webp");
      expect(withLocalCalls).toBe(1);
      const meta = await sharp(rendered).metadata();
      expect(meta.format).toBe("webp");
      expect(meta.width).toBe(64);
    } finally {
      setStorageBackend(null);
      await rm(root, { recursive: true, force: true });
    }

    let readBytesCalls = 0;
    const remoteBackend: StorageBackend = {
      kind: "s3",
      exists: async () => true,
      stat: async () => null,
      readBytes: async () => {
        readBytesCalls++;
        return new Uint8Array(sample);
      },
      readStream: () => {
        throw new Error("unused");
      },
      putBytes: async () => {},
      putFromFile: async () => {},
      putObjects: async () => {},
      remove: async () => true,
      listEntries: async () => [],
      withLocalFile: () => {
        throw new Error("withLocalFile should not be called for s3 variants");
      },
    };

    setStorageBackend(remoteBackend);
    try {
      const rendered = await renderVariant("images/remote.png", 64, "jpeg");
      expect(readBytesCalls).toBe(1);
      const meta = await sharp(rendered).metadata();
      expect(meta.format).toBe("jpeg");
      expect(meta.width).toBe(64);
    } finally {
      setStorageBackend(null);
    }
  });
});

describe("ensureVariant and removeVariants", () => {
  const original = imageKey();

  beforeAll(async () => {
    await writeFile(
      storedFilePath(original),
      await sharp({
        create: {
          width: 900,
          height: 600,
          channels: 3,
          background: { r: 40, g: 90, b: 200 },
        },
      })
        .png()
        .toBuffer()
    );
  });

  afterAll(async () => {
    await removeVariants(original);
    await rm(storedFilePath(original), { force: true });
  });

  it("resizes to webp/jpeg/png at separate paths and does not upscale smaller images", async () => {
    for (const fmt of ["webp", "jpeg", "png"] as const) {
      const path = await ensureVariant(original, 256, fmt);
      const meta = await sharp(path).metadata();
      expect(meta.format).toBe(fmt);
      expect(meta.width).toBe(256);
    }

    const small = imageKey();
    await writeFile(
      storedFilePath(small),
      await sharp({
        create: {
          width: 40,
          height: 40,
          channels: 3,
          background: { r: 0, g: 0, b: 0 },
        },
      })
        .png()
        .toBuffer()
    );
    try {
      const meta = await sharp(await ensureVariant(small, 1024)).metadata();
      expect(meta.width).toBe(40);
    } finally {
      await removeVariants(small);
      await rm(storedFilePath(small), { force: true });
    }
  });

  it("generates a width once under concurrent requests and reuses the cached file", async () => {
    const path = variantPath(original, 64);
    await rm(path, { force: true });

    const results = await Promise.all(
      Array.from({ length: 8 }, () => ensureVariant(original, 64))
    );
    expect(new Set(results)).toEqual(new Set([path]));

    const { mtimeMs } = await stat(path);
    const bytes = await readFile(path);
    await ensureVariant(original, 64);
    expect((await stat(path)).mtimeMs).toBe(mtimeMs);
    expect(await readFile(path)).toEqual(bytes);
  });

  it("removes every generated variant format/width and tolerates missing ones", async () => {
    const temp = imageKey();
    await writeFile(
      storedFilePath(temp),
      await sharp({
        create: {
          width: 300,
          height: 300,
          channels: 3,
          background: { r: 255, g: 255, b: 255 },
        },
      })
        .png()
        .toBuffer()
    );

    try {
      await ensureVariant(temp, 64);
      await ensureVariant(temp, 256, "jpeg");

      await removeVariants(temp);
      for (const width of VARIANT_WIDTHS) {
        await expect(stat(variantPath(temp, width))).rejects.toThrow();
        await expect(stat(variantPath(temp, width, "jpeg"))).rejects.toThrow();
      }
      await expect(removeVariants(temp)).resolves.toBeUndefined();
    } finally {
      await rm(storedFilePath(temp), { force: true });
    }
  });

  it("auto-orients images using EXIF orientation before resizing variants", async () => {
    const key = imageKey();
    // 400x200 raw landscape pixels tagged with EXIF Orientation 6 (90° CW):
    // once auto-oriented, the image is portrait (height > width).
    const rotatedJpeg = await sharp({
      create: {
        width: 400,
        height: 200,
        channels: 3,
        background: { r: 20, g: 180, b: 90 },
      },
    })
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer();

    await writeFile(storedFilePath(key), rotatedJpeg);
    try {
      const rendered = await renderVariant(key, 64, "webp");
      const meta = await sharp(rendered).metadata();
      expect(meta.width).toBe(64);
      expect(meta.height).toBe(128);
    } finally {
      await removeVariants(key);
      await rm(storedFilePath(key), { force: true });
    }
  });

  it("derives all 9 variant keys and deletes them concurrently in removeVariants", async () => {
    const key = "images/parallel-check.png";
    const expectedKeys = variantKeys(key);
    expect(expectedKeys).toHaveLength(
      VARIANT_WIDTHS.length * VARIANT_FORMATS.length
    );

    let inFlight = 0;
    let peakInFlight = 0;
    const removedKeys: string[] = [];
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
      remove: (targetKey) => {
        removedKeys.push(targetKey);
        inFlight++;
        peakInFlight = Math.max(peakInFlight, inFlight);
        return new Promise<boolean>((resolve) => {
          pending.push(() => {
            inFlight--;
            resolve(true);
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
      const done = removeVariants(key);
      await Promise.resolve();

      expect(peakInFlight).toBe(expectedKeys.length);
      expect(peakInFlight).toBeGreaterThan(1);

      for (const release of pending.splice(0)) release();
      await done;

      expect(new Set(removedKeys)).toEqual(new Set(expectedKeys));
    } finally {
      for (const release of pending) release();
      setStorageBackend(null);
    }
  });
});
