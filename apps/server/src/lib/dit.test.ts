import { promisify } from "node:util";
import { zstdCompress } from "node:zlib";
import { describe, expect, it } from "bun:test";
import { encodeChunked, encodeTree } from "@backshelf/dit-wasm/test-pack";
import {
  DitError,
  DitErrorCode,
  ObjectKind,
  loadDit,
} from "@backshelf/dit-wasm/wasm";
import { packFrames } from "../hub/objects.js";
import { OBJECT_READ_CONCURRENCY } from "./concurrency.js";
import {
  dawFileExtension,
  decodeTreeTextLeafIds,
  isSupportedDaw,
  loadTextOnlyPack,
} from "./dit.js";
import { packRecords } from "./object-pack.js";
import { sampleBytes } from "./sample-objects.js";
import {
  type StorageBackend,
  objectKey,
  setStorageBackend,
} from "./storage.js";

const zstdCompressAsync = promisify(zstdCompress);

const enc = new TextEncoder();

function catchError(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  throw new Error("expected a throw");
}

describe("decodeTreeTextLeafIds", () => {
  it("extracts only LeafKind::Text ids and skips LeafKind::Blob ids", () => {
    const dit = loadDit();
    const textA = dit.objectHash(ObjectKind.Blob, enc.encode("<LiveSet/>"));
    const blobA = dit.objectHash(
      ObjectKind.Blob,
      enc.encode("opaque-vst3-blob-1")
    );
    const textB = dit.objectHash(
      ObjectKind.Blob,
      enc.encode('<MidiTrack Id="1"/>')
    );
    const blobB = dit.objectHash(
      ObjectKind.Blob,
      enc.encode("opaque-vst3-blob-2")
    );
    const textC = dit.objectHash(ObjectKind.Blob, enc.encode("<MainTrack/>"));

    const tree = encodeTree({
      parts: [
        { kind: "gap", leaves: [{ kind: "text", object: textA }] },
        {
          kind: "track",
          tag: "MidiTrack",
          id: "1",
          leaves: [
            { kind: "text", object: textB },
            { kind: "blob", tag: "ProcessorState", object: blobA },
            { kind: "blob", tag: "Buffer", object: blobB },
          ],
        },
        {
          kind: "section",
          tag: "MainTrack",
          leaves: [{ kind: "text", object: textC }],
        },
      ],
    });

    expect(decodeTreeTextLeafIds(tree)).toEqual([textA, textB, textC]);
  });

  it("rejects malformed or truncated trees with Corrupt DitError", () => {
    const valid = encodeTree({ parts: [{ kind: "gap", leaves: [] }] });
    for (const bad of [
      new Uint8Array(),
      Uint8Array.of(2, 0, 0, 0, 0),
      Uint8Array.of(1, 1, 0, 0, 0, 9),
      Buffer.concat([valid, Uint8Array.of(0)]),
    ]) {
      const error = catchError(() => decodeTreeTextLeafIds(bad));
      expect(error).toBeInstanceOf(DitError);
      expect((error as DitError).code).toBe(DitErrorCode.Corrupt);
    }
  });
});

describe("loadTextOnlyPack", () => {
  it("loads Trees, inline Text leaves, and Chunked Text leaf pieces while never reading Blob leaves", async () => {
    const dit = loadDit();
    const sharedGap = enc.encode("<LiveSet/>");
    const trackBeforeChunk1 = enc.encode(
      `<MidiTrack Id="1"><DeviceChain><Mixer><Volume><Manual Value="1.0" /></Volume></Mixer><Devices><PluginDevice Id="2"><PluginDesc><Vst3PluginInfo Id="0"><Name Value="Serum 2" /><Preset><Vst3Preset Id=""><ProcessorState>`
    );
    const trackBeforeChunk2 = enc.encode(
      `</ProcessorState></Vst3Preset></Preset></Vst3PluginInfo></PluginDesc></PluginDevice></Devices></DeviceChain></MidiTrack>`
    );
    const trackAfterHead = enc.encode(
      `<MidiTrack Id="1"><DeviceChain><Mixer><Volume><Manual Value="0.501187" /></Volume></Mixer><Devices><PluginDevice Id="2"><PluginDesc><Vst3PluginInfo Id="0"><Name Value="Serum 2" /><Preset><Vst3Preset Id=""><ProcessorState>`
    );

    const sharedGapHash = dit.objectHash(ObjectKind.Blob, sharedGap);
    const chunk1Hash = dit.objectHash(ObjectKind.Blob, trackBeforeChunk1);
    const chunk2Hash = dit.objectHash(ObjectKind.Blob, trackBeforeChunk2);
    const chunkedBeforeHead = encodeChunked([chunk1Hash]);
    const chunkedBeforeHeadHash = dit.objectHash(
      ObjectKind.Chunked,
      chunkedBeforeHead
    );
    const trackAfterHeadHash = dit.objectHash(ObjectKind.Blob, trackAfterHead);

    // Blob leaves referenced in the trees — their bodies are intentionally NOT
    // readable from storage and must never be requested.
    const omittedBlobBeforeHash = dit.objectHash(
      ObjectKind.Blob,
      enc.encode("plugin-state-v1")
    );
    const omittedBlobAfterHash = dit.objectHash(
      ObjectKind.Blob,
      enc.encode("plugin-state-v2")
    );

    const fromTreeBody = encodeTree({
      parts: [
        { kind: "gap", leaves: [{ kind: "text", object: sharedGapHash }] },
        {
          kind: "track",
          tag: "MidiTrack",
          id: "1",
          leaves: [
            { kind: "text", object: chunkedBeforeHeadHash },
            {
              kind: "blob",
              tag: "ProcessorState",
              object: omittedBlobBeforeHash,
            },
            { kind: "text", object: chunk2Hash },
          ],
        },
      ],
    });
    const toTreeBody = encodeTree({
      parts: [
        { kind: "gap", leaves: [{ kind: "text", object: sharedGapHash }] },
        {
          kind: "track",
          tag: "MidiTrack",
          id: "1",
          leaves: [
            { kind: "text", object: trackAfterHeadHash },
            {
              kind: "blob",
              tag: "ProcessorState",
              object: omittedBlobAfterHash,
            },
            { kind: "text", object: chunk2Hash },
          ],
        },
      ],
    });

    const fromTreeHash = dit.objectHash(ObjectKind.Tree, fromTreeBody);
    const toTreeHash = dit.objectHash(ObjectKind.Tree, toTreeBody);

    const store = new Map<string, { kind: number; body: Uint8Array }>([
      [fromTreeHash, { kind: ObjectKind.Tree, body: fromTreeBody }],
      [toTreeHash, { kind: ObjectKind.Tree, body: toTreeBody }],
      [sharedGapHash, { kind: ObjectKind.Blob, body: sharedGap }],
      [
        chunkedBeforeHeadHash,
        { kind: ObjectKind.Chunked, body: chunkedBeforeHead },
      ],
      [chunk1Hash, { kind: ObjectKind.Blob, body: trackBeforeChunk1 }],
      [chunk2Hash, { kind: ObjectKind.Blob, body: trackBeforeChunk2 }],
      [trackAfterHeadHash, { kind: ObjectKind.Blob, body: trackAfterHead }],
    ]);

    const kindByHash = new Map<string, number>([
      ...[...store.entries()].map(([hash, { kind }]) => [hash, kind] as const),
      [omittedBlobBeforeHash, ObjectKind.Blob],
      [omittedBlobAfterHash, ObjectKind.Blob],
    ]);

    const readHashes: string[] = [];
    const pack = await loadTextOnlyPack(
      fromTreeHash,
      toTreeHash,
      kindByHash,
      async (hash, kind) => {
        readHashes.push(hash);
        const entry = store.get(hash);
        if (!entry || entry.kind !== kind) {
          throw new Error(`unexpected read of ${hash} (kind ${kind})`);
        }
        return entry.body;
      }
    );

    // Blob leaves are never read, and shared leaves (sharedGap, chunk2) are read once.
    expect(readHashes).not.toContain(omittedBlobBeforeHash);
    expect(readHashes).not.toContain(omittedBlobAfterHash);
    expect(readHashes.filter((h) => h === sharedGapHash)).toHaveLength(1);
    expect(readHashes.filter((h) => h === chunk2Hash)).toHaveLength(1);

    const diff = loadDit().deepDiff(
      "ableton",
      pack,
      Buffer.from(fromTreeHash, "hex"),
      Buffer.from(toTreeHash, "hex")
    );
    expect(diff.tracks).toHaveLength(1);
    expect(diff.tracks[0]!.mixer?.volumeDb).toEqual({ from: 0, to: -6 });
    expect(diff.tracks[0]!.devices).toEqual([
      expect.objectContaining({
        name: "Serum 2",
        isPlugin: true,
        blobChanged: true,
      }),
    ]);
  });
});

describe("dawFileExtension and isSupportedDaw", () => {
  it("maps known DAWs to their native file extensions and falls back safely", () => {
    expect(dawFileExtension("ableton")).toBe("als");
    expect(dawFileExtension("logic")).toBe("logicx");
    expect(dawFileExtension("flstudio")).toBe("flp");
    expect(dawFileExtension("reaper")).toBe("rpp");
    expect(dawFileExtension("bitwig")).toBe("bwproject");
    expect(dawFileExtension("cubase")).toBe("cpr");
    expect(dawFileExtension(undefined)).toBe("als");
    expect(dawFileExtension(null)).toBe("als");
    expect(dawFileExtension("future-daw")).toBe("bin");

    expect(isSupportedDaw("ableton")).toBe(true);
    expect(isSupportedDaw("future-daw")).toBe(false);
    expect(isSupportedDaw(null)).toBe(false);
  });
});

function createBarrier(target: number) {
  let count = 0;
  let release!: () => void;
  const ready = new Promise<void>((resolve) => {
    release = resolve;
  });
  return async () => {
    count++;
    if (count >= target) {
      release();
    }
    await ready;
  };
}

function mockStorageBackend(
  readBytes: (key: string) => Promise<Uint8Array>
): StorageBackend {
  return {
    kind: "s3",
    exists: async () => true,
    stat: async () => null,
    readBytes,
    readStream: () => new ReadableStream(),
    putBytes: async () => {},
    putFromFile: async () => {},
    putObjects: async () => {},
    remove: async () => true,
    listEntries: async () => [],
    withLocalFile: async (_key, fn) => fn(""),
  };
}

describe("bounded-concurrency dit object reads", () => {
  it("loads distinct trees, text leaves, and chunked leaf pieces with bounded concurrency in loadTextOnlyPack", async () => {
    const dit = loadDit();
    const leafCount = OBJECT_READ_CONCURRENCY + 8;
    const chunkCount = OBJECT_READ_CONCURRENCY + 8;

    const store = new Map<string, { kind: number; body: Uint8Array }>();

    const chunkHashes: string[] = [];
    for (let i = 0; i < chunkCount; i++) {
      const body = enc.encode(`chunk-payload-${i}`);
      const hash = dit.objectHash(ObjectKind.Blob, body);
      store.set(hash, { kind: ObjectKind.Blob, body });
      chunkHashes.push(hash);
    }

    const chunkedManifest = encodeChunked(chunkHashes);
    const chunkedHash = dit.objectHash(ObjectKind.Chunked, chunkedManifest);
    store.set(chunkedHash, { kind: ObjectKind.Chunked, body: chunkedManifest });

    const blobLeafHashes: string[] = [];
    for (let i = 0; i < leafCount - 1; i++) {
      const body = enc.encode(`<Leaf Id="${i}"/>`);
      const hash = dit.objectHash(ObjectKind.Blob, body);
      store.set(hash, { kind: ObjectKind.Blob, body });
      blobLeafHashes.push(hash);
    }

    const allLeafHashes = [chunkedHash, ...blobLeafHashes];
    const fromTreeBody = encodeTree({
      parts: [
        {
          kind: "gap",
          leaves: allLeafHashes
            .slice(0, 12)
            .map((object) => ({ kind: "text", object })),
        },
      ],
    });
    const toTreeBody = encodeTree({
      parts: [
        {
          kind: "gap",
          leaves: allLeafHashes
            .slice(12)
            .map((object) => ({ kind: "text", object })),
        },
      ],
    });
    const fromTreeHash = dit.objectHash(ObjectKind.Tree, fromTreeBody);
    const toTreeHash = dit.objectHash(ObjectKind.Tree, toTreeBody);
    store.set(fromTreeHash, { kind: ObjectKind.Tree, body: fromTreeBody });
    store.set(toTreeHash, { kind: ObjectKind.Tree, body: toTreeBody });

    const kindByHash = new Map<string, number>(
      [...store.entries()].map(([hash, { kind }]) => [hash, kind])
    );

    const treeBarrier = createBarrier(2);
    const leafBarrier = createBarrier(OBJECT_READ_CONCURRENCY);
    const chunkBarrier = createBarrier(OBJECT_READ_CONCURRENCY);
    const chunkSet = new Set(chunkHashes);
    const leafSet = new Set(allLeafHashes);

    let inFlight = 0;
    let peakInFlight = 0;
    let treeInFlight = 0;
    let peakTreeInFlight = 0;

    const pack = await loadTextOnlyPack(
      fromTreeHash,
      toTreeHash,
      kindByHash,
      async (hash, kind) => {
        inFlight++;
        peakInFlight = Math.max(peakInFlight, inFlight);
        const isTree = hash === fromTreeHash || hash === toTreeHash;
        if (isTree) {
          treeInFlight++;
          peakTreeInFlight = Math.max(peakTreeInFlight, treeInFlight);
        }
        try {
          if (isTree) {
            await treeBarrier();
          } else if (leafSet.has(hash)) {
            await leafBarrier();
          } else if (chunkSet.has(hash)) {
            await chunkBarrier();
          }
          const entry = store.get(hash);
          if (!entry || entry.kind !== kind) {
            throw new Error(`unexpected read of ${hash}`);
          }
          return entry.body;
        } finally {
          if (isTree) treeInFlight--;
          inFlight--;
        }
      }
    );

    expect(peakTreeInFlight).toBe(2);
    expect(peakInFlight).toBeGreaterThan(1);
    expect(peakInFlight).toBeLessThanOrEqual(OBJECT_READ_CONCURRENCY);
    expect(peakInFlight).toBe(OBJECT_READ_CONCURRENCY);
    expect(pack.byteLength).toBeGreaterThan(0);
  });

  it("wraps unreadable object errors with cause in loadTextOnlyPack", async () => {
    const dit = loadDit();
    const leafBody = enc.encode("<LiveSet/>");
    const leafHash = dit.objectHash(ObjectKind.Blob, leafBody);
    const treeBody = encodeTree({
      parts: [{ kind: "gap", leaves: [{ kind: "text", object: leafHash }] }],
    });
    const treeHash = dit.objectHash(ObjectKind.Tree, treeBody);
    const kindByHash = new Map<string, number>([
      [treeHash, ObjectKind.Tree],
      [leafHash, ObjectKind.Blob],
    ]);
    const cause = new Error("storage timeout");

    try {
      await loadTextOnlyPack(treeHash, treeHash, kindByHash, async (hash) => {
        if (hash === treeHash) return treeBody;
        throw cause;
      });
      throw new Error("expected loadTextOnlyPack to reject");
    } catch (error) {
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toBe(`object ${leafHash} is unreadable`);
      expect((error as Error).cause).toBe(cause);
    }
  });

  it("prefetches sampleBytes with bounded concurrency while preserving exact leaf order", async () => {
    const dit = loadDit();
    const leafCount = OBJECT_READ_CONCURRENCY + 8;
    const leaves: string[] = [];
    const expectedBodies: Uint8Array[] = [];
    const framesByKey = new Map<string, Uint8Array>();

    for (let i = 0; i < leafCount; i++) {
      const body = enc.encode(`sample-chunk-${i}`);
      const hash = dit.objectHash(ObjectKind.Blob, body);
      const frame = new Uint8Array(
        await zstdCompressAsync(
          Buffer.concat([Buffer.from([ObjectKind.Blob]), body])
        )
      );
      leaves.push(hash);
      expectedBodies.push(body);
      framesByKey.set(objectKey(hash), frame);
    }

    const barrier = createBarrier(OBJECT_READ_CONCURRENCY);
    let inFlight = 0;
    let peakInFlight = 0;

    setStorageBackend(
      mockStorageBackend(async (key) => {
        inFlight++;
        peakInFlight = Math.max(peakInFlight, inFlight);
        try {
          await barrier();
          const frame = framesByKey.get(key);
          if (!frame) throw new Error(`missing ${key}`);
          return frame;
        } finally {
          inFlight--;
        }
      })
    );

    try {
      const received: Uint8Array[] = [];
      for await (const chunk of sampleBytes(leaves)) {
        received.push(chunk);
      }

      expect(received).toHaveLength(leafCount);
      for (let i = 0; i < leafCount; i++) {
        expect(Buffer.from(received[i]!).equals(expectedBodies[i]!)).toBe(true);
      }
      expect(peakInFlight).toBeGreaterThan(1);
      expect(peakInFlight).toBeLessThanOrEqual(OBJECT_READ_CONCURRENCY);
      expect(peakInFlight).toBe(OBJECT_READ_CONCURRENCY);
    } finally {
      setStorageBackend(null);
    }
  });

  it("prefetches packFrames with bounded concurrency while preserving exact requested order", async () => {
    const dit = loadDit();
    const recordCount = OBJECT_READ_CONCURRENCY + 8;
    const records: { hash: string; kind: number }[] = [];
    const framesByKey = new Map<string, Uint8Array>();

    for (let i = 0; i < recordCount; i++) {
      const body = enc.encode(`pack-frame-${i}`);
      const hash = dit.objectHash(ObjectKind.Blob, body);
      const frame = new Uint8Array(
        await zstdCompressAsync(
          Buffer.concat([Buffer.from([ObjectKind.Blob]), body])
        )
      );
      records.push({ hash, kind: ObjectKind.Blob });
      framesByKey.set(objectKey(hash), frame);
    }

    const barrier = createBarrier(OBJECT_READ_CONCURRENCY);
    let inFlight = 0;
    let peakInFlight = 0;

    setStorageBackend(
      mockStorageBackend(async (key) => {
        inFlight++;
        peakInFlight = Math.max(peakInFlight, inFlight);
        try {
          await barrier();
          const frame = framesByKey.get(key);
          if (!frame) throw new Error(`missing ${key}`);
          return frame;
        } finally {
          inFlight--;
        }
      })
    );

    try {
      const chunks: Uint8Array[] = [];
      for await (const chunk of packFrames(records)) {
        chunks.push(chunk);
      }
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          for (const chunk of chunks) controller.enqueue(chunk);
          controller.close();
        },
      });
      const decodedHashes: string[] = [];
      for await (const record of packRecords(stream)) {
        decodedHashes.push(record.hash);
      }

      expect(decodedHashes).toEqual(records.map((r) => r.hash));
      expect(peakInFlight).toBeGreaterThan(1);
      expect(peakInFlight).toBeLessThanOrEqual(OBJECT_READ_CONCURRENCY);
      expect(peakInFlight).toBe(OBJECT_READ_CONCURRENCY);
    } finally {
      setStorageBackend(null);
    }
  });
});
