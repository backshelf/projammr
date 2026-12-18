import { eq, inArray } from "drizzle-orm";
import {
  DAWS,
  type Daw,
  type DeepDiff,
  ObjectKind,
  type ObjectKindValue,
  type SetMeta,
  loadDit,
} from "@backshelf/dit-wasm/wasm";
import { db } from "../db/index.js";
import { saveContent } from "../db/queries/commits.js";
import { objects as objectsTable, saveObjects } from "../db/schema/objects.js";
import { deepDiffInWorker, materialiseInWorker } from "./dit-worker-client.js";
import { storedBody } from "./object-body.js";
import { sampleBytes, sampleLeaves } from "./sample-objects.js";

/**
 * Decodes a stored `Tree` body via `dit.wasm` and returns the hex object ids of
 * its `LeafKind::Text` leaves in order, skipping every `LeafKind::Blob` leaf so
 * opaque plugin state is never fetched from storage.
 */
export function decodeTreeTextLeafIds(body: Uint8Array): string[] {
  return loadDit().decodeTreeTextLeaves(body);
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
): Promise<Uint8Array<ArrayBuffer>> {
  if (kindByHash.get(fromTree) !== ObjectKind.Tree) {
    throw new Error(`from tree object ${fromTree} is missing or not a Tree`);
  }
  if (kindByHash.get(toTree) !== ObjectKind.Tree) {
    throw new Error(`to tree object ${toTree} is missing or not a Tree`);
  }

  const dit = loadDit();
  const records = new Map<
    string,
    { id: string; kind: ObjectKindValue; body: Uint8Array }
  >();

  const loadRecord = async (
    hash: string,
    kind: ObjectKindValue
  ): Promise<Uint8Array> => {
    const existing = records.get(hash);
    if (existing) return existing.body;
    try {
      const body = await readBody(hash, kind);
      records.set(hash, { id: hash, kind, body });
      return body;
    } catch (error) {
      throw new Error(`object ${hash} is unreadable`, { cause: error });
    }
  };

  const fromTreeBody = await loadRecord(fromTree, ObjectKind.Tree);
  const toTreeBody =
    toTree === fromTree
      ? fromTreeBody
      : await loadRecord(toTree, ObjectKind.Tree);

  const textLeafIds = new Set<string>(dit.decodeTreeTextLeaves(fromTreeBody));
  if (toTree !== fromTree) {
    for (const id of dit.decodeTreeTextLeaves(toTreeBody)) {
      textLeafIds.add(id);
    }
  }

  // One file at a time: a set's tree can name thousands of text leaves, and
  // opening them all at once can run the process out of file descriptors.
  for (const leafHash of textLeafIds) {
    const kind = kindByHash.get(leafHash);
    if (kind !== ObjectKind.Blob && kind !== ObjectKind.Chunked) {
      throw new Error(
        `text leaf ${leafHash} is missing or has unexpected kind ${String(kind)}`
      );
    }
    const body = await loadRecord(leafHash, kind);
    if (kind === ObjectKind.Chunked) {
      for (const chunkHash of dit.decodeChunked(body)) {
        if (kindByHash.get(chunkHash) !== ObjectKind.Blob) {
          throw new Error(
            `chunk ${chunkHash} of text leaf ${leafHash} is missing or not a Blob`
          );
        }
        await loadRecord(chunkHash, ObjectKind.Blob);
      }
    }
  }

  return dit.buildPack([...records.values()]);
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
  const records: { id: string; kind: ObjectKindValue; body: Uint8Array }[] = [];
  for (const { hash, kind } of objects) {
    try {
      records.push({
        id: hash,
        kind: kind as ObjectKindValue,
        body: await storedBody(hash, kind),
      });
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
    loadDit().buildPack(records),
    Buffer.from(tree, "hex"),
    Buffer.from(side, "hex"),
    { gzip: true }
  );
}
