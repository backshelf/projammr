"use client";

import { ArrowsUpDown, Filter as FilterIcon } from "@backshelf/icons";
import { Badge } from "@workspace/ui/components/badge";
import { Button } from "@workspace/ui/components/button";
import dynamic from "next/dynamic";
import { useState } from "react";

import { activeFilterCount, filterSheetLabel } from "./filter-sheet";
import type { FilterSheetProps } from "./FilterSheet";

// The sheet's Collapsible sections and save-view form are dead weight on a
// desktop, which never shows the button that opens it — split into its own
// chunk the same way `QueuePopover` defers `QueueList`, and loaded on first tap.
const FilterSheet = dynamic(
  () => import("./FilterSheet").then((m) => m.FilterSheet),
  { ssr: false }
);

/**
 * The phone toolbar's one button, for a list and a board alike: it counts the
 * filters in force and opens the sheet that holds what a desktop toolbar lays
 * out as menus.
 */
export function FilterSheetButton(
  props: Omit<FilterSheetProps, "open" | "onOpenChange">
) {
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const label = filterSheetLabel(props.filterColumns);
  const count = activeFilterCount(props.columnFilters, props.filterColumns);
  const Glyph = props.filterColumns?.length ? FilterIcon : ArrowsUpDown;

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="lg"
        aria-label={count > 0 ? `${label} (${count} active)` : label}
        onClick={() => {
          setLoaded(true);
          setOpen(true);
        }}
      >
        <Glyph className="h-4 w-4" aria-hidden />
        <span aria-hidden>{label}</span>
        {count > 0 && (
          <Badge variant="secondary" aria-hidden>
            {count}
          </Badge>
        )}
      </Button>
      {loaded && <FilterSheet {...props} open={open} onOpenChange={setOpen} />}
    </>
  );
}
