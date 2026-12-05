"use client";

import { fieldKind } from "@/fields";
import {
  type CustomFieldValues,
  isCustomFieldKey,
  withCustomFieldValue,
} from "@/fields/custom-field";
import type { RowData } from "@tanstack/react-table";
import { useLatestRef } from "@workspace/ui/hooks/use-latest-ref";
import {
  type Dispatch,
  type SetStateAction,
  useCallback,
  useMemo,
} from "react";

import type {
  CellValue,
  DataTableProps,
  EditableCellConfig,
} from "./generic-table-types";
import { rowIdOf } from "./row-id";

type RowPatchFn<TData> = (
  value: CellValue,
  row: TData
) => Record<string, unknown>;

type UseTableEditingOptions<TData extends RowData> = {
  editableCells: Record<string, EditableCellConfig> | undefined;
  newRow?: DataTableProps<TData>["newRow"];
  onCellSave: DataTableProps<TData>["onCellSave"];
  canEdit: boolean;
  data: readonly TData[];
  setData: Dispatch<SetStateAction<TData[]>>;
};

/**
 * Optimistic inline cell editing with per-field rollback on save failure.
 *
 * Withholds `editableCells` and `newRow` from viewers. Columns that save under
 * another field name (such as a status id) patch via their field kind's
 * `optimisticPatch`, and custom-field columns patch their key inside the row's
 * `fields` bag. Prior values are read synchronously from a committed ref so
 * React 19 batching never skips rollback, and failed saves restore only the
 * specific field they optimistically wrote (leaving concurrent sibling edits
 * on the same row intact).
 */
export function useTableEditing<TData extends RowData>({
  editableCells: editableCellsProp,
  newRow: newRowProp,
  onCellSave,
  canEdit,
  data,
  setData,
}: UseTableEditingOptions<TData>) {
  const editableCells = canEdit ? editableCellsProp : undefined;
  const newRow = canEdit ? newRowProp : undefined;
  const dataRef = useLatestRef(data);

  const patchBySavedField = useMemo(() => {
    const map = new Map<string, RowPatchFn<TData>>();
    for (const [columnId, config] of Object.entries(editableCells ?? {})) {
      if (isCustomFieldKey(columnId)) {
        map.set(columnId, (value, row) => ({
          fields: withCustomFieldValue(
            (row as { fields?: CustomFieldValues }).fields,
            columnId,
            value
          ),
        }));
        continue;
      }
      const { saveAs, optimisticPatch } = fieldKind(config.type);
      if (saveAs && optimisticPatch) {
        map.set(saveAs, (value) => optimisticPatch(value, config));
      }
    }
    return map;
  }, [editableCells]);

  const applyOptimisticPatch = useCallback(
    (rowId: number, field: string, value: CellValue) => {
      setData((prev) =>
        prev.map((row) => {
          if (rowIdOf(row) !== rowId) return row;
          const patch = patchBySavedField.get(field);
          if (patch) return { ...row, ...patch(value, row) } as TData;
          return { ...row, [field]: value } as TData;
        })
      );
    },
    [patchBySavedField, setData]
  );

  const handleCellSave = useCallback(
    async (
      rowId: number,
      field: string,
      value: CellValue
    ): Promise<boolean> => {
      if (!onCellSave) return false;

      // Capture only the prior values of the field(s) this save touches,
      // synchronously from the committed ref, before issuing the save.
      const existing = dataRef.current.find((row) => rowIdOf(row) === rowId);
      const isCustom = isCustomFieldKey(field);
      const priorCustomValue =
        existing && isCustom
          ? ((existing as { fields?: CustomFieldValues }).fields?.[field] ??
            null)
          : undefined;
      const optimisticPatch =
        existing && !isCustom
          ? (patchBySavedField.get(field)?.(value, existing) ?? {
              [field]: value,
            })
          : null;
      const priorEntries =
        existing && optimisticPatch
          ? Object.entries(optimisticPatch).map(([key, optimisticValue]) => [
              key,
              (existing as Record<string, unknown>)[key],
              optimisticValue,
            ])
          : null;

      applyOptimisticPatch(rowId, field, value);

      let ok: boolean;
      try {
        ok = await onCellSave(rowId, field, value);
      } catch {
        ok = false;
      }

      if (!ok && existing) {
        setData((prev) =>
          prev.map((row) => {
            if (rowIdOf(row) !== rowId) return row;
            if (isCustom) {
              const fields = (row as { fields?: CustomFieldValues }).fields;
              const currentVal = fields?.[field] ?? null;
              if (!Object.is(currentVal, value)) return row;
              return {
                ...row,
                fields: withCustomFieldValue(
                  fields,
                  field,
                  (priorCustomValue ?? null) as CellValue
                ),
              } as TData;
            }
            if (!priorEntries) return row;
            let changed = false;
            const restored: Record<string, unknown> = {
              ...(row as Record<string, unknown>),
            };
            for (const [key, priorValue, optimisticValue] of priorEntries) {
              if (Object.is(restored[key as string], optimisticValue)) {
                restored[key as string] = priorValue;
                changed = true;
              }
            }
            return changed ? (restored as TData) : row;
          })
        );
      }
      return ok;
    },
    [onCellSave, dataRef, patchBySavedField, applyOptimisticPatch, setData]
  );

  const canSave = canEdit && Boolean(onCellSave);

  const config = useMemo(
    () => ({
      editableCells,
      newRow,
      handleCellSave,
      canSave,
    }),
    [editableCells, newRow, handleCellSave, canSave]
  );

  return {
    editableCells,
    patchBySavedField,
    applyOptimisticPatch,
    handleCellSave,
    canSave,
    config,
  };
}
