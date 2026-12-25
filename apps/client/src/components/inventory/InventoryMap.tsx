"use client";

import { INVENTORY_MAP_COOKIE } from "@/components/inventory/inventory-map-cookie";
import { useInventoryQuery } from "@/components/inventory/inventory-search-context";
import { flagCookie } from "@/lib/flag-cookie";
import { CollapsibleSection } from "@workspace/ui/components/layout/collapsible-section";
import { useState, type ReactNode } from "react";

/** The fold's head, which the page also shows while the map is laid out. */
export const INVENTORY_MAP_LABEL = "MAP";

/** What the map's marks stand for, in one line. */
export type InventoryMapKey = {
  /** What a square is: "device", "sample". */
  item: string;
  /** What the picture says: "Sets joined to the devices they use." */
  caption: string;
  /** Anything else a mark says: what a thicker line means, an amber square. */
  note: string;
};

/**
 * The fold the inventory map sits in, so the list is what the page opens on.
 * It stays the way this browser last left it. Typing a search folds it out of
 * the results' way until the box is empty again; unfolding it meanwhile shows
 * the matches lit, and is not kept as the choice.
 */
export function InventoryMap({
  sets,
  initialOpen,
  mapKey,
  children,
}: {
  /** How many sets the map draws. */
  sets: number;
  initialOpen: boolean;
  mapKey: InventoryMapKey;
  children: ReactNode;
}) {
  const searching = useInventoryQuery() !== "";
  const [open, setOpen] = useState(initialOpen);
  const [openInSearch, setOpenInSearch] = useState(false);
  if (!searching && openInSearch) setOpenInSearch(false);

  const onOpenChange = (next: boolean) => {
    if (searching) return setOpenInSearch(next);
    setOpen(next);
    document.cookie = flagCookie(INVENTORY_MAP_COOKIE, next);
  };

  return (
    <CollapsibleSection
      label={INVENTORY_MAP_LABEL}
      count={sets}
      open={searching ? openInSearch : open}
      onOpenChange={onOpenChange}
    >
      <p className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-small text-ink-soft">
        <span>{mapKey.caption}</span>
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className="size-2 rounded-full bg-ink-faint" />
          set
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className="size-2 bg-ink-soft" />
          {mapKey.item}
        </span>
        <span>{mapKey.note}</span>
      </p>
      <div className="flex flex-col gap-3">{children}</div>
    </CollapsibleSection>
  );
}
