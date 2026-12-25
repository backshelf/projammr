"use client";

import type { TableActionResult } from "@/components/tables/generic-table-types";
import type { BulkSelection } from "@/entities/api";
import { linkTracks } from "@/entities/collection/api";
import { bulkRemoveEntities } from "@/entities/mutations";
import { addRelation } from "@/entities/track/api";
import { browserApi } from "@/lib/browser-api";
import {
  applyMutation,
  defineMutation,
  type MutationRouter,
} from "@/lib/mutation";
import {
  type ActionError,
  isActionError,
  toActionResult,
} from "@workspace/api/lib/action-result";
import { pluralizeCount } from "@workspace/session-diff/format";

export type DuplicableKind = "track" | "collection";

/**
 * Copies one track or collection. `relationTypeId` also relates a track's copy
 * to the original as that type of it; when only that half fails, the copy
 * stands and `unlinked` says why.
 */
export async function duplicateOne(
  kind: DuplicableKind,
  id: number,
  options: { title?: string; relationTypeId?: number }
): Promise<{ id: number; title: string; unlinked?: string } | ActionError> {
  const request = {
    params: { path: { id: String(id) } },
    body: options.title === undefined ? {} : { title: options.title },
  };
  const res =
    kind === "track"
      ? await browserApi.POST("/api/tracks/{id}/duplicate", request)
      : await browserApi.POST("/api/collections/{id}/duplicate", request);
  const copy = await toActionResult<{ id: number; title: string }>(
    res,
    `Failed to duplicate ${kind}`
  );
  if (isActionError(copy)) return copy;

  if (options.relationTypeId !== undefined) {
    const linked = await addRelation(
      browserApi,
      copy.id,
      id,
      options.relationTypeId
    );
    if (isActionError(linked)) {
      return { id: copy.id, title: copy.title, unlinked: linked.error };
    }
  }
  return { id: copy.id, title: copy.title };
}

async function requestDuplicates(
  kind: DuplicableKind,
  projectId: number,
  selection: BulkSelection,
  collectionId?: number
): Promise<{ ids: number[] } | ActionError> {
  const body = { projectId, selection };
  const res =
    kind === "track"
      ? await browserApi.POST("/api/tracks/bulk/duplicate", { body })
      : await browserApi.POST("/api/collections/bulk/duplicate", { body });
  const copies = await toActionResult<{ ids: number[] }>(
    res,
    `Failed to duplicate ${kind}s`
  );
  if (isActionError(copies) || collectionId === undefined) return copies;

  const linked = await linkTracks(browserApi, collectionId, copies.ids);
  return isActionError(linked) ? linked : copies;
}

/**
 * A table's Duplicate: copies the selection, and in a collection's own table
 * puts the copies at the end of it. Undo deletes the copies.
 */
export async function duplicateRows(
  kind: DuplicableKind,
  {
    projectId,
    selection,
    title,
    router,
    collectionId,
  }: {
    projectId: number;
    selection: BulkSelection;
    /** Names the original in the message when it is the only one. */
    title?: string;
    router: MutationRouter;
    collectionId?: number;
  }
): Promise<TableActionResult> {
  const result = await applyMutation(
    defineMutation(
      () => requestDuplicates(kind, projectId, selection, collectionId),
      ["route"]
    ),
    router
  );
  if (isActionError(result)) return { ok: false, message: result.error };

  const { ids } = result;
  const named = title !== undefined && ids.length === 1;
  return {
    ok: true,
    message: `Duplicated ${named ? title : pluralizeCount(ids.length, kind)}`,
    undo: async () => {
      const removed = await applyMutation(
        bulkRemoveEntities(kind, projectId, { ids }),
        router
      );
      return isActionError(removed)
        ? { ok: false, message: removed.error }
        : {
            ok: true,
            message: `Removed ${ids.length === 1 ? "the copy" : `${ids.length} copies`}`,
          };
    },
  };
}
