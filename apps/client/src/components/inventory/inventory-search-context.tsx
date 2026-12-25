"use client";

import {
  createContext,
  use,
  useDeferredValue,
  useEffect,
  useMemo,
  useState,
} from "react";

/**
 * How long the constellation graph waits after the last search keystroke
 * before highlighting matches and animating the camera (`MOVE_MS = 250`).
 */
export const GRAPH_SEARCH_DEBOUNCE_MS = 250;

type InventorySearchInput = {
  search: string;
  setSearch: (search: string) => void;
};

const InventorySearchInputContext = createContext<InventorySearchInput | null>(
  null
);
const InventoryQueryContext = createContext<string | null>(null);
const InventoryGraphQueryContext = createContext<string | null>(null);

/**
 * An inventory page's search box lives in the page head, while the graph and
 * the rows it filters sit lower on the page: components with no ancestry
 * between them. This provider is their shared ground with three separate
 * channels so typing stays synchronous in the input, list filtering runs at
 * deferred priority, and WebGL graph highlighting waits for input to pause.
 */
export function InventorySearchProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [search, setSearch] = useState("");
  const normalizedQuery = search.trim().toLowerCase();
  const deferredQuery = useDeferredValue(normalizedQuery);
  const [graphQuery, setGraphQuery] = useState(normalizedQuery);

  useEffect(() => {
    const timer = setTimeout(
      () => setGraphQuery(normalizedQuery),
      GRAPH_SEARCH_DEBOUNCE_MS
    );
    return () => clearTimeout(timer);
  }, [normalizedQuery]);

  const inputValue = useMemo(() => ({ search, setSearch }), [search]);

  return (
    <InventorySearchInputContext value={inputValue}>
      <InventoryQueryContext value={deferredQuery}>
        <InventoryGraphQueryContext value={graphQuery}>
          {children}
        </InventoryGraphQueryContext>
      </InventoryQueryContext>
    </InventorySearchInputContext>
  );
}

/** Synchronous search box state for the inventory header input. */
export const useInventorySearchInput = () => {
  const value = use(InventorySearchInputContext);
  if (!value)
    throw new Error(
      "useInventorySearchInput requires an InventorySearchProvider"
    );
  return value;
};

/** Deferred, trimmed, lower-cased search query for filtering inventory rows. */
export const useInventoryQuery = () => {
  const value = use(InventoryQueryContext);
  if (value === null)
    throw new Error("useInventoryQuery requires an InventorySearchProvider");
  return value;
};

/** Debounced, trimmed, lower-cased search query for constellation highlights. */
export const useInventoryGraphQuery = () => {
  const value = use(InventoryGraphQueryContext);
  if (value === null)
    throw new Error(
      "useInventoryGraphQuery requires an InventorySearchProvider"
    );
  return value;
};
