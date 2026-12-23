import { describe, expect, it } from "bun:test";
import { encodeChunked, encodeTree } from "@backshelf/dit-wasm/test-pack";
import { ObjectKind, loadDit } from "@backshelf/dit-wasm/wasm";
import { dawFileExtension, isSupportedDaw, loadTextOnlyPack } from "./dit.js";

const enc = new TextEncoder();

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
