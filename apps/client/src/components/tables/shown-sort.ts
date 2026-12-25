/** The order a table's rows arrive in when nobody has chosen a sort. */
export type DefaultSort = { id: string; desc: boolean };

type Direction = "asc" | "desc";

/** The slice of a TanStack column that reading and changing its sort needs. */
export type SortedColumn = {
  id: string;
  getIsSorted: () => false | Direction;
  toggleSorting: (desc?: boolean) => void;
  clearSorting: () => void;
};

const directionOf = (sort: DefaultSort): Direction =>
  sort.desc ? "desc" : "asc";

/**
 * The direction `column` reads as sorted in: its own, or the default order's
 * while the view names no sort (`sorted` false). The default is only shown,
 * never written, so an untouched view keeps following it.
 */
export function shownSort(
  column: Pick<SortedColumn, "id" | "getIsSorted">,
  sorted: boolean,
  defaultSort: DefaultSort | undefined
): false | Direction {
  if (sorted) return column.getIsSorted();
  return defaultSort?.id === column.id ? directionOf(defaultSort) : false;
}

/**
 * Moves `column` to its next sort. The default order's own column only has the
 * reverse left to offer, so it flips there and back; every other column cycles
 * as TanStack has it, ending at the default order.
 */
export function toggleShownSort(
  column: SortedColumn,
  defaultSort: DefaultSort | undefined
): void {
  if (defaultSort?.id !== column.id) {
    column.toggleSorting();
    return;
  }
  const reversed = !defaultSort.desc;
  if (column.getIsSorted() === (reversed ? "desc" : "asc"))
    column.clearSorting();
  else column.toggleSorting(reversed);
}
