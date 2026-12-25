import { filterViewQuery } from "@/lib/table-params";
import type { SavedView } from "@workspace/api/api";
import { useState } from "react";

const isAt = (view: SavedView, query: string) =>
  filterViewQuery(view.config.query) === query;

/**
 * The saved view the table is on, given its current view query: the one it
 * matches, however it got there, and still that one, `changed`, once the table
 * has been arranged away from it. A table put back to its plain state is on
 * none.
 */
export function useActiveView(
  views: SavedView[],
  query: string
): { view: SavedView; changed: boolean } | null {
  const [activeId, setActiveId] = useState<number | null>(null);
  const active = views.find((view) => view.id === activeId);
  // The view it is already on wins over another saved with the same query.
  const matched =
    active && isAt(active, query)
      ? active
      : views.find((view) => isAt(view, query));
  const view = matched ?? (query === "" ? undefined : active);
  const nextId = view?.id ?? null;
  if (nextId !== activeId) setActiveId(nextId);
  return view ? { view, changed: view !== matched } : null;
}
