import { PINNED_CELL } from "@workspace/ui/components/table";
import { cn } from "@workspace/ui/lib/utils";

/**
 * The grid's identity cell. It takes its solid ground only once columns have
 * scrolled beneath it (`data-scrolled-columns`, set by `GridTable`), so at
 * rest the page's own colour shows through the table.
 */
export const GRID_PINNED_CELL = cn(
  PINNED_CELL,
  "bg-transparent group-data-scrolled-columns/grid:bg-paper"
);
