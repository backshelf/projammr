"use client";

import {
  columnLabel,
  type LabelledColumn,
} from "@/components/tables/column-label";
import type { DefaultSort } from "@/components/tables/shown-sort";
import { ArrowDown, ArrowUp } from "@backshelf/icons";
import { Button } from "@workspace/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@workspace/ui/components/dropdown-menu";

/** Dates and counts are looked for from the top: the latest, the most. */
const DESCENDING_FIRST = /(At|Date|Count)$/;

/**
 * The order every column of the board lists its cards in. Choosing the current
 * one again turns it around.
 */
export function BoardSortMenu({
  columns,
  sort,
  onSort,
}: {
  columns: LabelledColumn[];
  /** The order on show, the default's while none is chosen. */
  sort: DefaultSort;
  onSort: (sort: DefaultSort) => void;
}) {
  const current = columns.find((column) => column.id === sort.id);
  const Arrow = sort.desc ? ArrowDown : ArrowUp;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="coarse:min-h-11"
        >
          <Arrow aria-hidden />
          {current ? `Sort: ${columnLabel(current)}` : "Sort"}
          <span className="sr-only">
            {sort.desc ? ", descending" : ", ascending"}
          </span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-80 overflow-y-auto">
        <DropdownMenuRadioGroup value={sort.id}>
          {columns.map((column) => (
            <DropdownMenuRadioItem
              key={column.id}
              value={column.id}
              onClick={() =>
                onSort({
                  id: column.id,
                  desc:
                    column.id === sort.id
                      ? !sort.desc
                      : DESCENDING_FIRST.test(column.id),
                })
              }
            >
              {columnLabel(column)}
              {column.id === sort.id && (
                <Arrow className="ml-auto" aria-hidden />
              )}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
