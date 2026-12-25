"use client";

import type {
  TableAction,
  TableActionResult,
} from "@/components/tables/generic-table-types";
import type { MoveTarget } from "@/components/tables/data-table-context";
import type { EntityTableRootProps } from "@/components/tables/entity-table-props";
import { useRowActions } from "@/components/tables/use-row-actions";
import { useTableDelete } from "@/components/tables/use-table-delete";
import { inStatusOrder } from "@/components/status/status-order";
import type { EntityTableRow } from "@/entities/table-types";
import { ConfirmDeleteDialog } from "@workspace/ui/components/confirm-delete-dialog";
import { useLatestRef } from "@workspace/ui/hooks/use-latest-ref";
import type { TableEntityKind } from "@workspace/api/api";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { type RefObject, useCallback, useMemo, useState } from "react";

import type { BoardCardMenu, BoardHandle } from "./board-types";

const MoveToProjectDialog = dynamic(
  () => import("../MoveToProjectDialog").then((m) => m.MoveToProjectDialog),
  { ssr: false }
);

const NONE_SELECTED: number[] = [];
const NO_SELECTION = () => {};
/** A board has no list order to move a card up or down. */
const NO_ROWS: never[] = [];

/** An action that reads the board again once it, or its undo, has run: either
 *  can take a card off the board or put one on it. */
function refreshing<Row>(
  action: TableAction<Row>,
  refresh: () => void
): TableAction<Row> {
  return {
    ...action,
    run: async (selection) => {
      const result = await action.run(selection);
      if (!result.ok) return result;
      refresh();
      return undoRefreshing(result, refresh);
    },
  };
}

/** `result` with an Undo that reads the board again once it has gone through. */
function undoRefreshing<R extends { undo?: () => Promise<TableActionResult> }>(
  result: R,
  refresh: () => void
): R {
  const { undo } = result;
  if (!undo) return result;
  return {
    ...result,
    undo: async () => {
      const undone = await undo();
      if (undone.ok) refresh();
      return undone;
    },
  };
}

/**
 * The list's row menu for a board's cards. `table` is what the kind's table
 * would be handed, so a card can do what the row can; the board's own handle
 * does the saving, and is told to read its cards again after anything that
 * moves them on or off it.
 */
export function useBoardCards<K extends TableEntityKind>({
  table,
  board,
  canEdit,
}: {
  table: EntityTableRootProps<K>;
  board: RefObject<BoardHandle | null>;
  canEdit: boolean;
}) {
  type Row = EntityTableRow[K];
  const router = useRouter();
  const [moveTarget, setMoveTarget] = useState<MoveTarget<Row> | null>(null);
  const entityLabel = table.entityLabel ?? "record";

  const refresh = useCallback(() => board.current?.refresh(), [board]);
  // Runs `change` and, once it has gone through, reads the board again.
  const thenRefresh = useCallback(
    <
      Args extends unknown[],
      R extends { ok: boolean; undo?: () => Promise<TableActionResult> },
    >(
      change: ((...args: Args) => Promise<R>) | undefined
    ) =>
      change &&
      (async (...args: Args) => {
        const result = await change(...args);
        if (!result.ok) return result;
        refresh();
        return undoRefreshing(result, refresh);
      }),
    [refresh]
  );

  const actions = useMemo(
    () => table.actions?.map((action) => refreshing(action, refresh)),
    [table.actions, refresh]
  );
  const statuses = useMemo(
    () => table.bulkStatuses && inStatusOrder(table.bulkStatuses),
    [table.bulkStatuses]
  );

  const deletion = useTableDelete({
    deleteKind: canEdit ? table.deleteKind : undefined,
    entityLabel,
    onRowDelete: thenRefresh(table.rowActions?.onDelete),
    onBulkDelete: undefined,
    clearSelection: NO_SELECTION,
  });

  const build = useRowActions<Row>({
    entityLabel,
    canEdit,
    canSave: canEdit,
    peek: table.peek,
    setPeekId: (id) => board.current?.openPeek(id),
    setRenaming: (renaming) => board.current?.setRenaming(renaming),
    selectedIds: NONE_SELECTED,
    orderedStatuses: statuses,
    bulkCollections: table.bulkCollections,
    bulkLabels: table.bulkLabels,
    bulkPriorityLevels: table.bulkPriorityLevels,
    onBulkPatch: undefined,
    onBulkAddToCollection: canEdit
      ? thenRefresh(table.onBulkAddToCollection)
      : undefined,
    onBulkSetLabels: canEdit ? thenRefresh(table.onBulkSetLabels) : undefined,
    onBulkMove: undefined,
    onBulkDelete: undefined,
    requestDelete: deletion.requestDelete,
    handleCellSave: async (rowId, field, value) =>
      (await board.current?.saveField(rowId, field, value)) ?? false,
    editableCells: table.editableCells,
    reorder: undefined,
    moveToProject: canEdit ? table.moveToProject : undefined,
    setMoveTarget,
    rowActions: canEdit
      ? table.rowActions
      : table.rowActions && { ...table.rowActions, onDelete: undefined },
    actions: canEdit ? actions : undefined,
    data: table.data,
    topLevelRows: NO_ROWS,
  });

  // Built per card as its menu opens, so the board never re-renders for it.
  const buildRef = useLatestRef(build);
  const menuFor = useCallback(
    (row: Row): BoardCardMenu => {
      const { target, onRenameSave, ...config } = buildRef.current(row, row.id);
      return { config, target, onRenameSave };
    },
    [buildRef]
  );

  const { moveToProject } = table;
  return {
    menuFor,
    dialogs: (
      <>
        <ConfirmDeleteDialog
          {...deletion.dialog}
          title={`Delete ${deletion.pendingDelete?.label ?? entityLabel}?`}
          {...table.deleteCopy?.(1, [])}
        />
        {moveToProject && moveTarget && "row" in moveTarget && (
          <MoveToProjectDialog
            open
            onOpenChange={(open) => !open && setMoveTarget(null)}
            entityKind={moveToProject.kind}
            entityLabel={entityLabel}
            target={moveTarget}
            currentProjectId={moveToProject.projectId}
            onMoved={(projectId) => {
              setMoveTarget(null);
              router.push(
                moveToProject.hrefInProject(moveTarget.row, projectId)
              );
            }}
          />
        )}
      </>
    ),
  };
}
