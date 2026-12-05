"use client";

import { fieldWriteBody } from "@/fields/custom-field";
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
import { type MouseEvent, type ReactNode, useState } from "react";
import { toast } from "sonner";

import { BulkActionsBar } from "../BulkActionsBar";
import { useDataTable } from "../data-table-context";
import type { FilterColumnConfig } from "../generic-table-types";
import { rowIdOf } from "../row-id";
import { offeredActions, runTableAction } from "../table-actions";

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
    onBulkSetLabels,
    onBulkMove,
    moveToProject,
    onBulkDelete,
    requestDelete,
    setMoveTarget,
    actions,
    data,
  } = useDataTable<RowData>();
  const { undoWindowMs } = useFeedbackPolicy();
  const [pendingMutation, setPendingMutation] =
    useState<PendingBulkMutation | null>(null);
  const [confirming, setConfirming] = useState(false);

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
            statuses={orderedStatuses}
            collections={bulkCollections}
            labels={bulkLabels}
            priorityLevels={bulkPriorityLevels}
            onSetStatus={
              onBulkPatch
                ? (statusId) => {
                    const statusName = orderedStatuses?.find(
                      (s) => s.id === statusId
                    )?.name;
                    return runOrConfirm(
                      statusName ? `Set status to ${statusName}` : "Set status",
                      async () => {
                        const r = await onBulkPatch(bulkSelection, {
                          statusId,
                        });
                        if (r.ok) {
                          toast.success(
                            `Updated ${r.count ?? selectedCount} ${entityLabel}s`
                          );
                          clearSelection();
                        } else {
                          toast.error("Bulk status change failed");
                        }
                      }
                    );
                  }
                : undefined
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
                      clearSelection();
                    } else {
                      toast.error("Bulk add to collection failed");
                    }
                  }
                : undefined
            }
            onSetLabels={
              onBulkSetLabels
                ? (add, remove) => {
                    const addedNames = add
                      .map((id) => bulkLabels?.find((l) => l.id === id)?.name)
                      .filter(Boolean);
                    const removedNames = remove
                      .map((id) => bulkLabels?.find((l) => l.id === id)?.name)
                      .filter(Boolean);
                    const actionLabel =
                      addedNames.length > 0
                        ? `Add label ${addedNames.join(", ")}`
                        : removedNames.length > 0
                          ? `Remove label ${removedNames.join(", ")}`
                          : "Update labels";
                    return runOrConfirm(actionLabel, async () => {
                      const r = await onBulkSetLabels(bulkSelection, {
                        add,
                        remove,
                      });
                      if (r.ok) {
                        toast.success(
                          `Updated ${r.count ?? selectedCount} ${entityLabel}s`
                        );
                        clearSelection();
                      } else {
                        toast.error("Bulk label change failed");
                      }
                    });
                  }
                : undefined
            }
            onSetPriority={
              onBulkPatch
                ? (priorityId) => {
                    const levelName = bulkPriorityLevels?.find(
                      (l) => l.id === priorityId
                    )?.name;
                    return runOrConfirm(
                      levelName
                        ? `Set priority to ${levelName}`
                        : "Set priority",
                      async () => {
                        const r = await onBulkPatch(bulkSelection, {
                          priorityId,
                        });
                        if (r.ok) {
                          toast.success(
                            `Updated ${r.count ?? selectedCount} ${entityLabel}s`
                          );
                          clearSelection();
                        } else {
                          toast.error("Bulk priority change failed");
                        }
                      }
                    );
                  }
                : undefined
            }
            fields={bulkFields}
            onSetField={
              onBulkPatch
                ? (key, value) => {
                    const fieldName = bulkFields?.find(
                      (f) => `cf_${f.id}` === key
                    )?.name;
                    return runOrConfirm(
                      fieldName ? `Update ${fieldName}` : "Update field",
                      async () => {
                        const r = await onBulkPatch(
                          bulkSelection,
                          fieldWriteBody(key, value)
                        );
                        if (r.ok) {
                          toast.success(
                            `Updated ${r.count ?? selectedCount} ${entityLabel}s`
                          );
                          clearSelection();
                        } else {
                          toast.error("Bulk field change failed");
                        }
                      }
                    );
                  }
                : undefined
            }
            actions={offeredActions(actions, selectedRows, (action) =>
              runOrConfirm(action.label, async () => {
                const ok = await runTableAction(
                  action,
                  bulkSelection,
                  `${entityLabel}s`,
                  undoWindowMs
                );
                if (ok) clearSelection();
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
