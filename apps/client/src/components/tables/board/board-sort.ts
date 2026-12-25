import type { SortableColumn } from "../cards/filter-sheet";
import type { LabelledColumn } from "../column-label";
import type { DefaultSort } from "../shown-sort";

/** Dates and counts are looked for from the top: the latest, the most. */
const DESCENDING_FIRST = /(At|Date|Count)$/;

/** Whether a column's first sort runs from its highest value down. */
export const sortsDescendingFirst = (columnId: string): boolean =>
  DESCENDING_FIRST.test(columnId);

/**
 * A board's columns as the phone sheet's Sort section reads them. A board has
 * no table instance to ask, so each reads and writes the view's one sort,
 * going round its first direction, the reverse, and none.
 */
export function boardSortColumns(
  columns: LabelledColumn[],
  sort: DefaultSort | undefined,
  onSort: (sort: DefaultSort | undefined) => void
): SortableColumn[] {
  return columns.map((column) => {
    const { id } = column;
    const current = sort?.id === id ? sort : undefined;
    const first = sortsDescendingFirst(id);
    return {
      ...column,
      getIsSorted: () =>
        current !== undefined && (current.desc ? "desc" : "asc"),
      toggleSorting: (desc) => {
        if (desc !== undefined) onSort({ id, desc });
        else if (!current) onSort({ id, desc: first });
        else if (current.desc === first) onSort({ id, desc: !first });
        else onSort(undefined);
      },
      clearSorting: () => onSort(undefined),
    };
  });
}
