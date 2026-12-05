import { eq, inArray } from "drizzle-orm";
import {
  DAWS,
  type Daw,
  type DeepDiff,
  type SetMeta,
} from "@workspace/dit/wasm";
import { db } from "../db/index.js";
import { saveContent } from "../db/queries/commits.js";
import { objects as objectsTable, saveObjects } from "../db/schema/objects.js";
import { deepDiffInWorker, materialiseInWorker } from "./dit-worker-client.js";
import { storedBody } from "./object-body.js";
import { sampleBytes, sampleLeaves } from "./sample-objects.js";

/** Object kind bytes, matching `dit_core::store::ObjectKind`. */
const KIND_BLOB = 1;
const KIND_CHUNKED = 2;
const KIND_TREE = 3;

/** Tree encoding constants, matching `dit_core::store::codec`. */
const TREE_VERSION = 1;
const LEAF_TEXT = 0;
const LEAF_BLOB = 1;
const OBJECT_ID_BYTES = 32;

/** A pack record's header: `[id 32][kind u8][body length u32 LE]`. */
const RECORD_HEADER_BYTES = 37;

/** Lays out records `[id 32][kind u8][body length u32 LE][body]` in one buffer. */
function buildPack(
  records: { hash: string; kind: number; body: Uint8Array }[]
): Buffer {
  let total = 0;
  for (const { body } of records)
    total += RECORD_HEADER_BYTES + body.byteLength;
  // Allocate an unpooled ArrayBuffer so the pack transfers zero-copy to the dit worker.
  const pack = Buffer.from(new Uint8Array(total).buffer);
  let offset = 0;
  for (const { hash, kind, body } of records) {
    Buffer.from(hash, "hex").copy(pack, offset);
    pack[offset + 32] = kind;
    pack.writeUInt32LE(body.byteLength, offset + 33);
    pack.set(body, offset + RECORD_HEADER_BYTES);
    offset += RECORD_HEADER_BYTES + body.byteLength;
  }
  return pack;
}

/**
 * Decodes a stored `Tree` body and returns the hex object ids of its
 * `LeafKind::Text` leaves in order, skipping every `LeafKind::Blob` leaf so
 * opaque plugin state is never fetched from storage.
 *
 * Wire format (`dit_core::store::codec`):
 *   tree    = u8 version (1) || u32 part_count || part*
 *   part    = u8 kind (0..=2) || opt_str tag || opt_str id || u32 leaf_count || leaf*
 *   leaf    = u8 kind (0 Text, 1 Blob) || opt_str tag || [u8; 32] object_id
 *   opt_str = u8 0 | u8 1 || u32 byte_len || UTF-8 bytes
 */
export function decodeTreeTextLeafIds(body: Uint8Array): string[] {
  const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
  let offset = 0;

  const ensure = (bytes: number) => {
    if (offset + bytes > body.byteLength) {
      throw new Error("truncated tree object");
    }
  };
  const readU8 = (): number => {
    ensure(1);
    return body[offset++]!;
  };
  const readU32 = (): number => {
    ensure(4);
    const value = view.getUint32(offset, true);
    offset += 4;
    return value;
  };
  const skipOptStr = (): void => {
    const present = readU8();
    if (present === 0) return;
    if (present !== 1) {
      throw new Error(`invalid opt_str tag ${present} in tree object`);
    }
    const len = readU32();
    ensure(len);
    offset += len;
  };

  const version = readU8();
  if (version !== TREE_VERSION) {
    throw new Error(`unknown tree version ${version}`);
  }

  const partCount = readU32();
  const textLeafIds: string[] = [];

  for (let p = 0; p < partCount; p++) {
    const partKind = readU8();
    if (partKind > 2) {
      throw new Error(`unknown part kind ${partKind} in tree object`);
    }
    skipOptStr();
    skipOptStr();

    const leafCount = readU32();
    for (let l = 0; l < leafCount; l++) {
      const leafKind = readU8();
      if (leafKind !== LEAF_TEXT && leafKind !== LEAF_BLOB) {
        throw new Error(`unknown leaf kind ${leafKind} in tree object`);
      }
      skipOptStr();
      ensure(OBJECT_ID_BYTES);
      if (leafKind === LEAF_TEXT) {
        textLeafIds.push(
          Buffer.from(body.subarray(offset, offset + OBJECT_ID_BYTES)).toString(
            "hex"
          )
        );
      }
      offset += OBJECT_ID_BYTES;
    }
  }

  if (offset !== body.byteLength) {
    throw new Error(
      `tree object has ${body.byteLength - offset} trailing bytes`
    );
  }

  return textLeafIds;
}

/** Decodes the 32-byte chunk object ids of a `Chunked` leaf body. */
function decodeChunkIds(body: Uint8Array): string[] {
  if (body.byteLength % OBJECT_ID_BYTES !== 0) {
    throw new Error("chunked object body is not a whole number of object ids");
  }
  const ids: string[] = [];
  for (let at = 0; at < body.byteLength; at += OBJECT_ID_BYTES) {
    ids.push(
      Buffer.from(body.subarray(at, at + OBJECT_ID_BYTES)).toString("hex")
    );
  }
  return ids;
}

export type ObjectBodyReader = (
  hash: string,
  kind: number
) => Promise<Uint8Array>;

/**
 * Builds an in-memory pack containing ONLY the two saves' `Tree` objects,
 * their `LeafKind::Text` leaves, and the `Blob` chunks of any `Chunked` Text
 * leaf. `LeafKind::Blob` leaves referenced by either tree are never read.
 */
export async function loadTextOnlyPack(
  fromTree: string,
  toTree: string,
  kindByHash: ReadonlyMap<string, number>,
  readBody: ObjectBodyReader = storedBody
): Promise<Buffer> {
  if (kindByHash.get(fromTree) !== KIND_TREE) {
    throw new Error(`from tree object ${fromTree} is missing or not a Tree`);
  }
  if (kindByHash.get(toTree) !== KIND_TREE) {
    throw new Error(`to tree object ${toTree} is missing or not a Tree`);
  }

  const records = new Map<
    string,
    { hash: string; kind: number; body: Uint8Array }
  >();

  const loadRecord = async (
    hash: string,
    kind: number
  ): Promise<Uint8Array> => {
    const existing = records.get(hash);
    if (existing) return existing.body;
    try {
      const body = await readBody(hash, kind);
      records.set(hash, { hash, kind, body });
      return body;
    } catch (error) {
      throw new Error(`object ${hash} is unreadable`, { cause: error });
    }
  };

  const fromTreeBody = await loadRecord(fromTree, KIND_TREE);
  const toTreeBody =
    toTree === fromTree ? fromTreeBody : await loadRecord(toTree, KIND_TREE);

  const textLeafIds = new Set<string>(decodeTreeTextLeafIds(fromTreeBody));
  if (toTree !== fromTree) {
    for (const id of decodeTreeTextLeafIds(toTreeBody)) {
      textLeafIds.add(id);
    }
  }

  // One file at a time: a set's tree can name thousands of text leaves, and
  // opening them all at once can run the process out of file descriptors.
  for (const leafHash of textLeafIds) {
    const kind = kindByHash.get(leafHash);
    if (kind !== KIND_BLOB && kind !== KIND_CHUNKED) {
      throw new Error(
        `text leaf ${leafHash} is missing or has unexpected kind ${String(kind)}`
      );
    }
    const body = await loadRecord(leafHash, kind);
    if (kind === KIND_CHUNKED) {
      for (const chunkHash of decodeChunkIds(body)) {
        if (kindByHash.get(chunkHash) !== KIND_BLOB) {
          throw new Error(
            `chunk ${chunkHash} of text leaf ${leafHash} is missing or not a Blob`
          );
        }
        await loadRecord(chunkHash, KIND_BLOB);
      }
    }
  }

  return buildPack([...records.values()]);
}

export type DeepDiffSavesInput = {
  daw: Daw;
  fromSaveId: number;
  fromTree: string;
  fromMeta?: SetMeta | null;
  toSaveId: number;
  toTree: string;
  toMeta?: SetMeta | null;
  samplesReplaced?: string[];
};

/**
 * Loads a Text-leaf-only pack for two stored saves — their `Tree` objects,
 * their `LeafKind::Text` leaves, and the chunks of any chunked Text leaf,
 * never reading any `LeafKind::Blob` object — and computes their structured
 * `DeepDiff` through a fresh `dit.wasm` instance.
 */
export async function deepDiffSaves(
  input: DeepDiffSavesInput
): Promise<DeepDiff> {
  const {
    daw,
    fromSaveId,
    fromTree,
    fromMeta,
    toSaveId,
    toTree,
    toMeta,
    samplesReplaced,
  } = input;

  const saveIds =
    fromSaveId === toSaveId ? [fromSaveId] : [fromSaveId, toSaveId];
  const linked = await db
    .select({ hash: objectsTable.hash, kind: objectsTable.kind })
    .from(saveObjects)
    .innerJoin(objectsTable, eq(objectsTable.hash, saveObjects.objectHash))
    .where(inArray(saveObjects.saveId, saveIds));

  const kindByHash = new Map<string, number>();
  for (const row of linked) {
    kindByHash.set(row.hash, row.kind);
  }

  const pack = await loadTextOnlyPack(fromTree, toTree, kindByHash);
  return deepDiffInWorker(
    daw,
    pack,
    Buffer.from(fromTree, "hex"),
    Buffer.from(toTree, "hex"),
    {
      fromMeta: fromMeta ?? undefined,
      toMeta: toMeta ?? undefined,
      samplesReplaced,
    }
  );
}

/** Known DAW module id -> project/set file extension (without leading dot). */
const DAW_FILE_EXTENSIONS: Record<string, string> = {
  ableton: "als",
  logic: "logicx",
  flstudio: "flp",
  reaper: "rpp",
  bitwig: "bwproject",
  cubase: "cpr",
};

/** True when `daw` is a DAW module compiled into `dit.wasm`. */
export function isSupportedDaw(daw: string | null | undefined): daw is Daw {
  return daw != null && (DAWS as readonly string[]).includes(daw);
}

/**
 * File extension (without leading dot) for a DAW module id. Defaults to `"als"`
 * when no DAW id is recorded and `"bin"` for an unmapped future DAW id.
 */
export function dawFileExtension(daw?: string | null): string {
  if (!daw) return "als";
  return DAW_FILE_EXTENSIONS[daw] ?? "bin";
}

/**
 * A save's set file, as dit writes it on checkout: a raw save (a file the
 * reader could not decode) is its stored file verbatim, reassembled from its
 * chunks when the object is Chunked; any other save is rebuilt from the objects
 * it links, through dit.wasm for the save's DAW, and gzipped. Each rebuild
 * takes a fresh module instance and drops it when done, so the memory a large
 * set grows it to is reclaimed rather than kept for the process. Any other save
 * with no content, or an object it needs missing or corrupt, throws, and the
 * caller answers 500 rather than a partial set.
 */
export async function saveFile(
  saveId: number,
  dawOverride?: string | null
): Promise<Uint8Array> {
  const { tree, side, raw, daw: saveDaw, objects } = await saveContent(saveId);
  const daw = dawOverride || saveDaw || "ableton";
  if (raw !== null) {
    const rawObject = objects.find((o) => o.hash === raw);
    if (!rawObject) {
      throw new Error(`save ${saveId} does not link its raw object ${raw}`);
    }
    const parts: Uint8Array[] = [];
    for await (const part of sampleBytes(
      await sampleLeaves(raw, rawObject.kind)
    )) {
      parts.push(part);
    }
    return Buffer.concat(parts);
  }
  if (tree == null || side == null) {
    throw new Error(`save ${saveId} has no tree or side object`);
  }

  // One file at a time: a set's tree names thousands of leaves, and opening
  // them all at once can run the process out of file descriptors.
  const records: { hash: string; kind: number; body: Uint8Array }[] = [];
  for (const { hash, kind } of objects) {
    try {
      records.push({ hash, kind, body: await storedBody(hash, kind) });
    } catch (error) {
      throw new Error(`object ${hash} of save ${saveId} is unreadable`, {
        cause: error,
      });
    }
  }

  if (!isSupportedDaw(daw)) {
    throw new Error(`save ${saveId} uses unsupported DAW "${daw}"`);
  }

  return materialiseInWorker(
    daw,
    buildPack(records),
    Buffer.from(tree, "hex"),
    Buffer.from(side, "hex"),
    { gzip: true }
  );
}
