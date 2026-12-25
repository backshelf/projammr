"use client";

import type {
  BulkLabelChange,
  BulkLabelled,
  BulkPatched,
  BulkSelection,
} from "@/entities/api";
import {
  bulkMoveEntities,
  bulkPatchEntities,
  bulkRemoveEntities,
  bulkSetEntityLabels,
  patchEntityField,
  removeEntity,
  undoBulkChange,
} from "@/entities/mutations";
import { useRemoveOwnedAudio } from "@/components/music-player/player-hooks";
import { undoDelete } from "@/entities/trash";
import { useMutate } from "@/hooks/use-mutate";
import type {
  BulkWriteResult,
  CellValue,
  TableActionResult,
} from "@/components/tables/generic-table-types";
import type { TableEntityKind } from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";
import { pluralizeCount } from "@workspace/session-diff/format";
import { useCallback, useMemo } from "react";
import { toast } from "sonner";

/**
 * The handlers a table hands to the `DataTable` root for editing, bulk patching and
 * deleting rows of one entity kind, with the toast and error mapping done
 * once here.
 *
 * A cell editor commits a value the field registry has already parsed, so the
 * value reaching here is the shape both the API and the row's accessor read.
 * `saveField` handles a field that is not a plain patch on the entity (a
 * collection track number) and returns `undefined` to fall through to the
 * default.
 */
export function useEntityMutations(
  kind: TableEntityKind,
  projectId: number,
  options: {
    saveField?: (
      rowId: number,
      field: string,
      value: CellValue
    ) => Promise<boolean | undefined>;
  } = {}
) {
  const mutate = useMutate();
  const removeOwnedAudio = useRemoveOwnedAudio();
  const { saveField } = options;

  const onCellSave = useCallback(
    async (rowId: number, field: string, value: CellValue) => {
      const handled = await saveField?.(rowId, field, value);
      if (handled !== undefined) return handled;

      const result = await mutate(patchEntityField(kind, rowId, field, value));
      if (isActionError(result)) {
        toast.error(`Save failed: ${result.error}`);
        return false;
      }
      return true;
    },
    [kind, mutate, saveField]
  );

  const undoOf = useCallback(
    (undo: BulkPatched["undo"] | BulkLabelled["undo"]) =>
      undo.length === 0
        ? undefined
        : async (): Promise<TableActionResult> => {
            const { restored, changedSince, failed } = await mutate(
              undoBulkChange(kind, projectId, undo)
            );
            if (failed) {
              return { ok: false, message: "Some rows could not be put back" };
            }
            const back = `Put ${pluralizeCount(restored, kind)} back`;
            if (changedSince === 0) return { ok: true, message: back };
            const kept = `${pluralizeCount(changedSince, kind)} changed since, so left alone`;
            return restored === 0
              ? { ok: false, message: `Nothing put back: ${kept}` }
              : { ok: true, message: `${back}. ${kept}` };
          },
    [kind, mutate, projectId]
  );

  const onBulkPatch = useCallback(
    async (
      selection: BulkSelection,
      patch: Record<string, unknown>
    ): Promise<BulkWriteResult> => {
      const result = await mutate(
        bulkPatchEntities(kind, projectId, selection, patch)
      );
      if (isActionError(result)) return { ok: false };
      return { ok: true, count: result.updated, undo: undoOf(result.undo) };
    },
    [kind, mutate, projectId, undoOf]
  );

  const onBulkDelete = useCallback(
    async (selection: BulkSelection) => {
      const result = await mutate(
        bulkRemoveEntities(kind, projectId, selection)
      );
      if (isActionError(result)) return { ok: false };
      removeOwnedAudio(kind, result.ids);
      return {
        ok: true,
        deleted: result.deleted,
        undo: undoDelete(mutate, { kind, projectId, ids: result.ids }),
      };
    },
    [kind, mutate, projectId, removeOwnedAudio]
  );

  const onBulkSetLabels = useCallback(
    async (
      selection: BulkSelection,
      labels: BulkLabelChange
    ): Promise<BulkWriteResult> => {
      const result = await mutate(
        bulkSetEntityLabels(kind, projectId, selection, labels)
      );
      if (isActionError(result)) return { ok: false };
      return { ok: true, count: result.updated, undo: undoOf(result.undo) };
    },
    [kind, mutate, projectId, undoOf]
  );

  const onBulkMove = useCallback(
    async (selection: BulkSelection, targetProjectId: number) => {
      const result = await mutate(
        bulkMoveEntities(kind, projectId, selection, targetProjectId)
      );
      if (isActionError(result)) return { ok: false };
      return {
        ok: true,
        count: result.moved,
        priorityFallbacks: result.priorityFallbacks,
      };
    },
    [kind, mutate, projectId]
  );

  const onRowDelete = useCallback(
    async (id: number, title?: string) => {
      const result = await mutate(removeEntity(kind, id));
      if (isActionError(result)) return { ok: false };
      removeOwnedAudio(kind, [id]);
      return {
        ok: true,
        undo: undoDelete(mutate, { kind, projectId, ids: [id], title }),
      };
    },
    [kind, mutate, projectId, removeOwnedAudio]
  );

  return useMemo(
    () => ({
      onCellSave,
      onBulkPatch,
      onBulkDelete,
      onBulkSetLabels,
      onBulkMove,
      onRowDelete,
    }),
    [
      onCellSave,
      onBulkPatch,
      onBulkDelete,
      onBulkSetLabels,
      onBulkMove,
      onRowDelete,
    ]
  );
}
