"use client";

import { type BulkSelection, selectedIdsOf } from "@/entities/api";
import { useDeleteGate } from "@/hooks/use-delete-gate";
import { toastActionResult } from "@/lib/action-toast";
import { useFeedbackPolicy } from "@/lib/policies/provider";
import type { DeleteKind } from "@/lib/policies/shell";
import { pluralizeCount } from "@workspace/session-diff/format";
import { useCallback } from "react";
import { toast } from "sonner";

import type { PendingDelete } from "./data-table-context";
import type { DeleteResult } from "./generic-table-types";

/** The toast of a delete; one that can be undone went to the trash. */
const deletedResult = (what: string, undo: DeleteResult["undo"]) => ({
  ok: true as const,
  message: undo ? `Moved ${what} to the trash` : `Deleted ${what}`,
  undo,
});

type UseTableDeleteOptions = {
  deleteKind: DeleteKind | undefined;
  entityLabel: string;
  onRowDelete:
    ((id: number, label: string) => Promise<DeleteResult>) | undefined;
  onBulkDelete:
    ((selection: BulkSelection) => Promise<DeleteResult>) | undefined;
  clearSelection: () => void;
};

/**
 * Coordinates single-row and bulk deletes behind the table's shared
 * `useDeleteGate` confirmation dialog.
 *
 * A single-id selection routes through `onRowDelete` when present (keeping
 * one-row deletes a single request without clearing selection); multi-row or
 * all-matching selections route through `onBulkDelete`, toasting the server's
 * deleted count and clearing selection on success. A result that carries an
 * Undo offers it in that one toast, for the whole batch.
 */
export function useTableDelete({
  deleteKind,
  entityLabel,
  onRowDelete,
  onBulkDelete,
  clearSelection,
}: UseTableDeleteOptions) {
  const { undoWindowMs } = useFeedbackPolicy();
  const canDelete = Boolean(onRowDelete || onBulkDelete);

  const runDelete = useCallback(
    async ({ selection, label }: PendingDelete) => {
      const namedIds = selectedIdsOf(selection);
      const single = namedIds?.length === 1 ? namedIds[0] : undefined;
      if (single != null && onRowDelete) {
        const r = await onRowDelete(single, label);
        if (r.ok) toastActionResult(deletedResult(label, r.undo), undoWindowMs);
        else toast.error(`Could not delete ${label}`);
        return;
      }
      if (!onBulkDelete) return;
      const r = await onBulkDelete(selection);
      if (r.ok) {
        toastActionResult(
          deletedResult(
            r.deleted == null ? label : pluralizeCount(r.deleted, entityLabel),
            r.undo
          ),
          undoWindowMs
        );
        clearSelection();
      } else {
        toast.error(`Could not delete ${label}`);
      }
    },
    [onRowDelete, onBulkDelete, clearSelection, entityLabel, undoWindowMs]
  );

  // Every surface's delete (a row's menu, the bulk bar, a custom cell) comes
  // through here so the policy gate stands in front of all of them at once.
  const deletion = useDeleteGate(deleteKind, runDelete);
  const { request: requestDelete } = deletion;

  const requestRowDelete = useCallback(
    (ids: number[], label: string) =>
      requestDelete({ selection: { ids }, label }),
    [requestDelete]
  );

  return {
    canDelete,
    requestDelete,
    requestRowDelete,
    pendingDelete: deletion.pending,
    dialog: deletion.dialog,
  };
}
