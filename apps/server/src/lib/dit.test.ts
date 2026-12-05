import { describe, expect, it } from "bun:test";
import { createHash } from "node:crypto";
import { loadDit } from "@workspace/dit/wasm";
import {
  dawFileExtension,
  decodeTreeTextLeafIds,
  isSupportedDaw,
  loadTextOnlyPack,
} from "./dit.js";

const enc = new TextEncoder();

const KIND_BLOB = 1;
const KIND_CHUNKED = 2;
const KIND_TREE = 3;

function hashObject(kind: number, body: Uint8Array): string {
  return createHash("sha256")
    .update(Uint8Array.of(kind))
    .update(body)
    .digest("hex");
}

function encodeU32(value: number): Uint8Array {
  const buf = new Uint8Array(4);
  new DataView(buf.buffer).setUint32(0, value, true);
  return buf;
}

function encodeOptStr(value?: string): Uint8Array {
  if (value === undefined) return Uint8Array.of(0);
  const bytes = enc.encode(value);
  return Buffer.concat([Uint8Array.of(1), encodeU32(bytes.byteLength), bytes]);
}

function encodeTree(
  parts: {
    kind: 0 | 1 | 2;
    tag?: string;
    id?: string;
    leaves: { kind: 0 | 1; tag?: string; hash: string }[];
  }[]
): Uint8Array {
  return Buffer.concat([
    Uint8Array.of(1),
    encodeU32(parts.length),
    ...parts.map((part) =>
      Buffer.concat([
        Uint8Array.of(part.kind),
        encodeOptStr(part.tag),
        encodeOptStr(part.id),
        encodeU32(part.leaves.length),
        ...part.leaves.map((leaf) =>
          Buffer.concat([
            Uint8Array.of(leaf.kind),
            encodeOptStr(leaf.tag),
            Buffer.from(leaf.hash, "hex"),
          ])
        ),
      ])
    ),
  ]);
}

describe("decodeTreeTextLeafIds", () => {
  it("extracts only LeafKind::Text ids and skips LeafKind::Blob ids", () => {
    const textA = hashObject(KIND_BLOB, enc.encode("<LiveSet/>"));
    const blobA = hashObject(KIND_BLOB, enc.encode("opaque-vst3-blob-1"));
    const textB = hashObject(KIND_BLOB, enc.encode('<MidiTrack Id="1"/>'));
    const blobB = hashObject(KIND_BLOB, enc.encode("opaque-vst3-blob-2"));
    const textC = hashObject(KIND_BLOB, enc.encode("<MainTrack/>"));

    const tree = encodeTree([
      { kind: 0, leaves: [{ kind: 0, hash: textA }] },
      {
        kind: 1,
        tag: "MidiTrack",
        id: "1",
        leaves: [
          { kind: 0, hash: textB },
          { kind: 1, tag: "ProcessorState", hash: blobA },
          { kind: 1, tag: "Buffer", hash: blobB },
        ],
      },
      {
        kind: 2,
        tag: "MainTrack",
        leaves: [{ kind: 0, hash: textC }],
      },
    ]);

    expect(decodeTreeTextLeafIds(tree)).toEqual([textA, textB, textC]);
  });

  it("rejects malformed or truncated trees", () => {
    expect(() => decodeTreeTextLeafIds(new Uint8Array())).toThrow(
      "truncated tree object"
    );
    expect(() => decodeTreeTextLeafIds(Uint8Array.of(2, 0, 0, 0, 0))).toThrow(
      "unknown tree version 2"
    );
    expect(() =>
      decodeTreeTextLeafIds(Uint8Array.of(1, 1, 0, 0, 0, 9))
    ).toThrow("unknown part kind 9");

    const valid = encodeTree([{ kind: 0, leaves: [] }]);
    expect(() =>
      decodeTreeTextLeafIds(Buffer.concat([valid, Uint8Array.of(0)]))
    ).toThrow("trailing bytes");
  });
});

describe("loadTextOnlyPack", () => {
  it("loads Trees, inline Text leaves, and Chunked Text leaf pieces while never reading Blob leaves", async () => {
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

    const sharedGapHash = hashObject(KIND_BLOB, sharedGap);
    const chunk1Hash = hashObject(KIND_BLOB, trackBeforeChunk1);
    const chunk2Hash = hashObject(KIND_BLOB, trackBeforeChunk2);
    const chunkedBeforeHead = Buffer.from(chunk1Hash, "hex");
    const chunkedBeforeHeadHash = hashObject(KIND_CHUNKED, chunkedBeforeHead);
    const trackAfterHeadHash = hashObject(KIND_BLOB, trackAfterHead);

    // Blob leaves referenced in the trees — their bodies are intentionally NOT
    // readable from storage and must never be requested.
    const omittedBlobBeforeHash = hashObject(
      KIND_BLOB,
      enc.encode("plugin-state-v1")
    );
    const omittedBlobAfterHash = hashObject(
      KIND_BLOB,
      enc.encode("plugin-state-v2")
    );

    const fromTreeBody = encodeTree([
      { kind: 0, leaves: [{ kind: 0, hash: sharedGapHash }] },
      {
        kind: 1,
        tag: "MidiTrack",
        id: "1",
        leaves: [
          { kind: 0, hash: chunkedBeforeHeadHash },
          { kind: 1, tag: "ProcessorState", hash: omittedBlobBeforeHash },
          { kind: 0, hash: chunk2Hash },
        ],
      },
    ]);
    const toTreeBody = encodeTree([
      { kind: 0, leaves: [{ kind: 0, hash: sharedGapHash }] },
      {
        kind: 1,
        tag: "MidiTrack",
        id: "1",
        leaves: [
          { kind: 0, hash: trackAfterHeadHash },
          { kind: 1, tag: "ProcessorState", hash: omittedBlobAfterHash },
          { kind: 0, hash: chunk2Hash },
        ],
      },
    ]);

    const fromTreeHash = hashObject(KIND_TREE, fromTreeBody);
    const toTreeHash = hashObject(KIND_TREE, toTreeBody);

    const store = new Map<string, { kind: number; body: Uint8Array }>([
      [fromTreeHash, { kind: KIND_TREE, body: fromTreeBody }],
      [toTreeHash, { kind: KIND_TREE, body: toTreeBody }],
      [sharedGapHash, { kind: KIND_BLOB, body: sharedGap }],
      [chunkedBeforeHeadHash, { kind: KIND_CHUNKED, body: chunkedBeforeHead }],
      [chunk1Hash, { kind: KIND_BLOB, body: trackBeforeChunk1 }],
      [chunk2Hash, { kind: KIND_BLOB, body: trackBeforeChunk2 }],
      [trackAfterHeadHash, { kind: KIND_BLOB, body: trackAfterHead }],
    ]);

    const kindByHash = new Map<string, number>([
      ...[...store.entries()].map(([hash, { kind }]) => [hash, kind] as const),
      [omittedBlobBeforeHash, KIND_BLOB],
      [omittedBlobAfterHash, KIND_BLOB],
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
