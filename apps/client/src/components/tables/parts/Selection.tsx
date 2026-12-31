"use client";

import { usePlayList } from "@/components/music-player/PlayList";
import type { BulkLabelChange } from "@/entities/api";
import { fieldWriteBody } from "@/fields/custom-field";
import { toastActionResult } from "@/lib/action-toast";
import { useFeedbackPolicy } from "@/lib/policies/provider";
import { pluralizeCount } from "@workspace/session-diff/format";
import type { RowData } from "@tanstack/react-table";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@workspace/ui/components/alert-dialog";
import { AnimatePresence } from "@workspace/ui/lib/motion";
import { type MouseEvent, type ReactNode, useMemo, useState } from "react";
import { toast } from "sonner";

import { BulkActionsBar } from "../BulkActionsBar";
import { useDataTable } from "../data-table-context";
import type {
  BulkWriteResult,
  FilterColumnConfig,
} from "../generic-table-types";
import { NameDialog } from "../NameDialog";
import { rowIdOf } from "../row-id";
import { offeredActions, runTableAction } from "../table-actions";
import { bulkFieldOf } from "../use-bulk-set-field-form";

/**
 * Human-readable summary of the active filter and scope targeted by an
 * all-matching (`{ all: true }`) bulk selection.
 */
export function describeBulkScope({
  globalFilter,
  columnFilters,
  filterColumns,
  scopeParams,
}: {
  globalFilter: string;
  columnFilters: Record<string, string>;
  filterColumns?: readonly FilterColumnConfig[];
  scopeParams?: Record<string, string>;
}): string {
  const parts: string[] = [];
  const trimmedSearch = globalFilter.trim();
  if (trimmedSearch) {
    parts.push(`Search: "${trimmedSearch}"`);
  }
  for (const [param, raw] of Object.entries(columnFilters)) {
    if (!raw) continue;
    // A grouped flag reads as its option alone ("No lyrics").
    const flag = filterColumns
      ?.flatMap((c) => ("flags" in c && c.flags?.[param] ? c.options : []))
      .find((option) => option.value === param);
    if (flag) {
      parts.push(flag.label);
      continue;
    }
    const col = filterColumns?.find((c) => c.param === param);
    if (col && col.control !== "range" && col.control !== "text") {
      const optionMap = new Map(
        col.options.map((option) => [option.value, option.label])
      );
      const valueLabel = raw
        .split(",")
        .map((token) => optionMap.get(token) ?? token)
        .join(", ");
      parts.push(`${col.label}: ${valueLabel}`);
    } else {
      parts.push(`${col?.label ?? param}: ${raw}`);
    }
  }
  if (parts.length > 0) return parts.join(" · ");
  if (scopeParams?.archived === "only") return "archived view";
  if (scopeParams?.collectionId) return "this collection";
  return "entire view";
}

/** The columns "Set field…" offers beside the custom fields, where a table can
 *  edit them. Status, priority and labels have menus of their own. */
const BULK_COLUMNS = [
  { key: "artists", name: "Artists" },
  { key: "releaseDate", name: "Release date" },
];

type PendingBulkMutation = {
  actionLabel: string;
  run: () => Promise<void>;
};

/**
 * The bulk actions bar, shown while any row is selected. Selection state is
 * written by several capabilities, so it lives in the root; this part only
 * renders the bar over it and turns the bar's actions into bulk calls.
 * Cross-page `{ all: true }` mutations always confirm with the exact active
 * count and scope before executing.
 */
export function Selection(): ReactNode {
  const {
    enableSelection,
    entityLabel,
    totalRows,
    selectedIds,
    selectAllMatching,
    setSelectAllMatching,
    canSelectAllMatching,
    bulkSelection,
    clearSelection,
    orderedStatuses,
    bulkCollections,
    bulkLabels,
    bulkPriorityLevels,
    bulkFields,
    filterColumns,
    urlState,
    onBulkPatch,
    onBulkAddToCollection,
    onBulkNewCollection,
    editableCells,
    onBulkSetLabels,
    onBulkMove,
    moveToProject,
    onBulkDelete,
    requestDelete,
    setMoveTarget,
    actions,
    data,
    topLevelRows,
  } = useDataTable<RowData>();
  const playList = usePlayList();
  const { undoWindowMs } = useFeedbackPolicy();
  const [pendingMutation, setPendingMutation] =
    useState<PendingBulkMutation | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [naming, setNaming] = useState<"collection" | "label" | null>(null);
  const fields = useMemo(
    () => [
      ...BULK_COLUMNS.flatMap(({ key, name }) => {
        const config = editableCells?.[key];
        return config ? [{ key, name, config }] : [];
      }),
      ...(bulkFields ?? []).map(bulkFieldOf),
    ],
    [editableCells, bulkFields]
  );

  // Drop any queued cross-page confirmation if selectAllMatching was reset
  // (for example after a filter change).
  if (!selectAllMatching && pendingMutation !== null) {
    setPendingMutation(null);
  }

  // An all-matching selection spans rows that are not loaded; the loaded ones
  // are what decides which declared actions it is offered.
  const selected = new Set<number | undefined>(selectedIds);
  const selectedRows = selectAllMatching
    ? data
    : data.filter((row) => selected.has(rowIdOf(row)));
  const selectedCount = selectAllMatching ? totalRows : selectedIds.length;
  const showBar =
    enableSelection && (selectedIds.length > 0 || selectAllMatching);

  // The ticked rows in the order they show, whatever order they were ticked in.
  const playable = () =>
    selectAllMatching
      ? undefined
      : topLevelRows
          .map((row) => rowIdOf(row.original))
          .filter((id): id is number => id !== undefined && selected.has(id));

  const scopeParams: Record<string, string> | undefined = bulkSelection.all
    ? Object.fromEntries(
        Object.entries(bulkSelection).filter(
          (entry): entry is [string, string] =>
            entry[0] !== "all" && typeof entry[1] === "string"
        )
      )
    : undefined;

  const scopeLabel = selectAllMatching
    ? describeBulkScope({
        globalFilter: urlState.state.globalFilter,
        columnFilters: urlState.state.columnFilters,
        filterColumns,
        scopeParams,
      })
    : undefined;

  const report = (result: BulkWriteResult, what: string) =>
    toastActionResult(
      result.ok
        ? {
            ok: true,
            message: `Updated ${pluralizeCount(result.count ?? selectedCount, entityLabel)}`,
            undo: result.undo,
          }
        : { ok: false, message: `Bulk ${what} change failed` },
      undoWindowMs
    );

  const patchSelection = async (
    patch: Record<string, unknown>,
    what: string
  ) => {
    if (onBulkPatch) report(await onBulkPatch(bulkSelection, patch), what);
  };

  const labelSelection = async (change: BulkLabelChange) => {
    if (onBulkSetLabels)
      report(await onBulkSetLabels(bulkSelection, change), "label");
  };

  const createNamed = async (name: string) => {
    if (naming === "label") {
      setNaming(null);
      await runOrConfirm(`Add label ${name}`, () =>
        labelSelection({ add: [], remove: [], names: [name] })
      );
      return;
    }
    const result = await onBulkNewCollection?.(name, selectedIds);
    if (!result?.ok) return;
    setNaming(null);
    if (result.open) {
      toast.success(
        `Made "${name}" with ${pluralizeCount(selectedIds.length, entityLabel)}`,
        { action: { label: "Open", onClick: result.open } }
      );
    }
  };

  const runOrConfirm = (
    actionLabel: string,
    run: () => Promise<void>
  ): Promise<void> => {
    if (!selectAllMatching) return run();
    setPendingMutation({ actionLabel, run });
    return Promise.resolve();
  };

  const confirmPending = async () => {
    if (!pendingMutation) return;
    setConfirming(true);
    try {
      await pendingMutation.run();
      setPendingMutation(null);
    } finally {
      setConfirming(false);
    }
  };

  return (
    <>
      {/* The bar mounts with its count already in it, which a screen reader
          does not announce; this region stays mounted so every change is. */}
      {enableSelection && (
        <span role="status" className="sr-only">
          {showBar
            ? selectAllMatching && scopeLabel
              ? `All ${pluralizeCount(selectedCount, entityLabel)} selected (${scopeLabel})`
              : `${pluralizeCount(selectedCount, entityLabel)} selected`
            : ""}
        </span>
      )}
      <AnimatePresence>
        {showBar && (
          <BulkActionsBar
            selectedCount={selectedCount}
            entityLabel={entityLabel}
            allMatching={selectAllMatching}
            scopeLabel={scopeLabel}
            totalMatchingCount={totalRows}
            canSelectAllMatching={canSelectAllMatching}
            onSelectAllMatching={() => setSelectAllMatching(true)}
            onClear={clearSelection}
            onPlay={playList ? () => playList.play(playable()) : undefined}
            onEnqueue={
              playList ? () => playList.enqueue(playable()) : undefined
            }
            statuses={orderedStatuses}
            collections={bulkCollections}
            labels={bulkLabels}
            priorityLevels={bulkPriorityLevels}
            onSetStatus={
              onBulkPatch &&
              ((statusId) => {
                const name = orderedStatuses?.find(
                  (s) => s.id === statusId
                )?.name;
                return runOrConfirm(
                  name ? `Set status to ${name}` : "Set status",
                  () => patchSelection({ statusId }, "status")
                );
              })
            }
            onAddToCollection={
              onBulkAddToCollection && !selectAllMatching
                ? async (collectionId) => {
                    const r = await onBulkAddToCollection(
                      collectionId,
                      selectedIds
                    );
                    if (r.ok) {
                      toast.success(
                        `Added ${r.count ?? selectedIds.length} to collection`
                      );
                    } else {
                      toast.error("Bulk add to collection failed");
                    }
                  }
                : undefined
            }
            onNewCollection={
              onBulkNewCollection && !selectAllMatching
                ? () => setNaming("collection")
                : undefined
            }
            onSetLabels={
              onBulkSetLabels &&
              ((add, remove) => {
                const namesOf = (ids: number[]) =>
                  ids
                    .map((id) => bulkLabels?.find((l) => l.id === id)?.name)
                    .filter(Boolean)
                    .join(", ");
                const added = namesOf(add);
                const removed = namesOf(remove);
                return runOrConfirm(
                  added
                    ? `Add label ${added}`
                    : removed
                      ? `Remove label ${removed}`
                      : "Update labels",
                  () => labelSelection({ add, remove })
                );
              })
            }
            onNewLabel={onBulkSetLabels && (() => setNaming("label"))}
            onSetPriority={
              onBulkPatch &&
              ((priorityId) => {
                const name = bulkPriorityLevels?.find(
                  (l) => l.id === priorityId
                )?.name;
                return runOrConfirm(
                  name ? `Set priority to ${name}` : "Set priority",
                  () => patchSelection({ priorityId }, "priority")
                );
              })
            }
            fields={fields}
            onSetField={
              onBulkPatch &&
              ((key, value) => {
                const name = fields.find((f) => f.key === key)?.name;
                return runOrConfirm(
                  name ? `Update ${name}` : "Update field",
                  () => patchSelection(fieldWriteBody(key, value), "field")
                );
              })
            }
            actions={offeredActions(actions, selectedRows, (action) =>
              runOrConfirm(action.label, async () => {
                await runTableAction(
                  action,
                  bulkSelection,
                  `${entityLabel}s`,
                  undoWindowMs
                );
              })
            )}
            onMove={
              onBulkMove && moveToProject
                ? () =>
                    setMoveTarget({
                      selection: bulkSelection,
                      count: selectAllMatching ? totalRows : selectedIds.length,
                    })
                : undefined
            }
            onDelete={
              onBulkDelete
                ? () =>
                    requestDelete({
                      selection: bulkSelection,
                      label:
                        selectAllMatching && scopeLabel
                          ? `all ${pluralizeCount(totalRows, entityLabel)} (${scopeLabel})`
                          : pluralizeCount(
                              selectAllMatching
                                ? totalRows
                                : selectedIds.length,
                              entityLabel
                            ),
                    })
                : undefined
            }
          />
        )}
      </AnimatePresence>

      <NameDialog
        open={naming !== null}
        onOpenChange={(open) => {
          if (!open) setNaming(null);
        }}
        title={
          naming === "label"
            ? `New label for ${pluralizeCount(selectedCount, entityLabel)}`
            : `New collection of ${pluralizeCount(selectedCount, entityLabel)}`
        }
        submitLabel={naming === "label" ? "Create and add" : "Create"}
        onSubmit={createNamed}
      />

      <AlertDialog
        open={pendingMutation !== null}
        onOpenChange={(open) => {
          if (!open && !confirming) setPendingMutation(null);
        }}
      >
        <AlertDialogContent confirm={confirming ? undefined : confirmPending}>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {pendingMutation
                ? `${pendingMutation.actionLabel} for all ${pluralizeCount(selectedCount, entityLabel)}?`
                : ""}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {`This will update all ${pluralizeCount(selectedCount, entityLabel)} matching ${scopeLabel ?? "this view"}, including rows not shown on this page.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={confirming}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={confirming}
              onClick={(event: MouseEvent) => {
                event.preventDefault();
                void confirmPending();
              }}
            >
              {`Apply to all ${selectedCount}`}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
