import { unlink } from "node:fs/promises";
import { resolve } from "node:path";
import { inArray } from "drizzle-orm";
import { db } from "../db/index.js";
import { acceptObjects } from "../db/queries/objects.js";
import {
  objects,
  repoObjects,
  saveObjects,
  saveSampleObjects,
} from "../db/schema/objects.js";
import { chunk } from "../lib/chunk.js";
import {
  concatBytes,
  encodeChunked,
  encodeTree,
  objectRecord,
  type PackRecord,
  packOf,
  recordBytes,
} from "@backshelf/dit-wasm/test-pack";
import { objectKey, storedFilePath } from "../lib/storage.js";

export {
  concatBytes,
  encodeChunked,
  encodeTree,
  objectRecord,
  packOf,
  recordBytes,
};

/**
 * Takes `record` into the repo as a pack of that one record, answering
 * whether the push stored it or the hub already had its bytes.
 */
export async function acceptRecord(
  repoId: number,
  pushedBy: string,
  record: PackRecord
): Promise<"stored" | "known"> {
  const { stored } = await acceptObjects(repoId, pushedBy, [record]);
  return stored > 0 ? "stored" : "known";
}

/**
 * Removes objects a test stored: their save and repo links, their rows and
 * their files, none of which a project's delete reaches.
 */
export async function removeObjects(hashes: string[]): Promise<void> {
  for (const batch of chunk(hashes, 5_000)) {
    await db.delete(saveObjects).where(inArray(saveObjects.objectHash, batch));
    await db
      .delete(saveSampleObjects)
      .where(inArray(saveSampleObjects.objectHash, batch));
    await db.delete(repoObjects).where(inArray(repoObjects.objectHash, batch));
    await db.delete(objects).where(inArray(objects.hash, batch));
    await Promise.all(
      batch.map((hash) =>
        unlink(resolve(storedFilePath(objectKey(hash)))).catch(
          (err: unknown) => {
            const code = (err as NodeJS.ErrnoException)?.code;
            // Parallel suites share deterministic fixture hashes; on Windows,
            // concurrent unlink/read of the same content-addressed file raises
            // EPERM (STATUS_DELETE_PENDING) or EBUSY.
            if (
              code === "ENOENT" ||
              (process.platform === "win32" &&
                (code === "EPERM" || code === "EBUSY"))
            ) {
              return;
            }
            throw err;
          }
        )
      )
    );
  }
}
