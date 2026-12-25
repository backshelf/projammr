import type { RowData, SortingState } from "@tanstack/react-table";
import { type Dispatch, type SetStateAction, useMemo, useRef } from "react";

import type { DataTableProps } from "./generic-table-types";
import { rowIdOf } from "./row-id";

const placeOf = (row: unknown, columnId: string) => {
  const value = (row as Record<string, unknown>)[columnId];
  return typeof value === "number" ? value : Number.POSITIVE_INFINITY;
};

/**
 * `rows` in the order their `columnId` numbers give, the unnumbered last, with
 * `rowId` moved to where `overId` stands and every row numbered from 1. The
 * same rows when either id is not among them.
 */
export function movedRows<TData>(
  rows: TData[],
  rowId: number,
  overId: number,
  columnId: string
): TData[] {
  const ordered = rows.toSorted((a, b) => {
    const [left, right] = [placeOf(a, columnId), placeOf(b, columnId)];
    return left === right ? 0 : left - right;
  });
  const from = ordered.findIndex((row) => rowIdOf(row) === rowId);
  const to = ordered.findIndex((row) => rowIdOf(row) === overId);
  if (from < 0 || to < 0 || from === to) return rows;
  ordered.splice(to, 0, ...ordered.splice(from, 1));
  return ordered.map((row, index) => ({ ...row, [columnId]: index + 1 }));
}

/**
 * Whether the table lists its rows by their place: unsorted, which is the
 * order the server gave, or sorted up by the place column itself.
 */
export function listsByPlace(
  sorting: SortingState,
  columnId: string,
  grouped: boolean
): boolean {
  if (grouped) return false;
  const [sort, ...rest] = sorting;
  if (!sort) return true;
  return rest.length === 0 && sort.id === columnId && !sort.desc;
}

/**
 * The table's `reorder` as its parts use it. `onMove` is there only while the
 * rows are listed by their place, since "up" means nothing in any other order;
 * it shows the move at once, puts the rows back when the save fails, and holds
 * a save until the one before it is done, so quick moves land in the order
 * they were made.
 */
export function useRowOrder<TData extends RowData>({
  reorder,
  data,
  setData,
  sorting,
  grouped,
}: {
  reorder: DataTableProps<TData>["reorder"];
  data: TData[];
  setData: Dispatch<SetStateAction<TData[]>>;
  sorting: SortingState;
  grouped: boolean;
}): DataTableProps<TData>["reorder"] {
  const savingRef = useRef<Promise<boolean> | null>(null);
  const movable =
    reorder != null && listsByPlace(sorting, reorder.columnId, grouped);

  return useMemo(() => {
    if (!reorder) return undefined;
    const save = reorder.onMove;
    if (!movable || !save) return { ...reorder, onMove: undefined };
    return {
      ...reorder,
      onMove: async (rowId, overId) => {
        const next = movedRows(data, rowId, overId, reorder.columnId);
        setData(next);
        const saveMove = () => save(rowId, overId).catch(() => false);
        const saving = savingRef.current
          ? savingRef.current.then(saveMove)
          : saveMove();
        savingRef.current = saving;
        const ok = await saving;
        if (savingRef.current === saving) savingRef.current = null;
        if (!ok) {
          setData((current) => (current === next ? data : current));
        }
        return ok;
      },
    };
  }, [reorder, movable, data, setData]);
}
