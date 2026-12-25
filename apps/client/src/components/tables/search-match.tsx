"use client";

import { Searched } from "@/components/search/Highlight";
import { tokenizeSearch } from "@/lib/search-scoring";
import type { RowData } from "@tanstack/react-table";
import {
  createContext,
  use,
  useCallback,
  useMemo,
  useState,
  type ReactNode,
} from "react";

/** A field a table's search reads, as its row carries it. */
export type SearchedField = {
  /** The column that shows it, or none when no column does. */
  column?: string;
  /** How the row's note names it: "in {label}". */
  label: string;
  text: string | null | undefined;
};

/**
 * What to say of a row whose match the reader cannot see. A hidden field is
 * named only when the row carries it with a searched word in it: "in ISRC". A
 * word in no field the row carries is most likely in the notes, which a
 * listing leaves out, but a row renamed since the search looks the same, so
 * that is only "match not shown", and nothing when `allSearched` is false:
 * the word may then be in a column on show that `fields` does not list.
 */
export function hiddenMatch(
  query: string,
  fields: readonly SearchedField[],
  isShown: (field: SearchedField) => boolean,
  allSearched: boolean
): string | null {
  const labels = new Set<string>();
  let unplaced = false;
  for (const word of tokenizeSearch(query)) {
    const holding = fields.filter(({ text }) =>
      text?.toLowerCase().includes(word)
    );
    if (holding.some(isShown)) continue;
    if (holding[0]) labels.add(holding[0].label);
    else unplaced = true;
  }
  if (labels.size > 0) return `in ${[...labels].join(", ")}`;
  return unplaced && allSearched ? "match not shown" : null;
}

type MatchContext = {
  query: string;
  allSearched: boolean;
  fieldsOf: (row: RowData) => readonly SearchedField[];
  columnShown: (column: string) => boolean;
};

const MatchContext = createContext<MatchContext | null>(null);

/**
 * Has a table's cells mark the searched words and its rows say where a match
 * they do not show is. `query` is what the reader has typed; the rows of a
 * server-read table answer it a moment later, so their notes keep to the query
 * that was typed when `rows` last changed. `serverRead` is whether the server
 * did the matching, over `fieldsOf` and the notes; a table filtered in the
 * browser matches on any of its columns.
 */
export function TableSearchMatches<TData extends RowData>({
  query,
  rows,
  fieldsOf,
  serverRead,
  columnVisibility,
  children,
}: {
  query: string;
  rows: readonly TData[];
  fieldsOf: ((row: TData) => readonly SearchedField[]) | undefined;
  serverRead: boolean;
  columnVisibility: Readonly<Record<string, boolean>>;
  children: ReactNode;
}) {
  const [answered, setAnswered] = useState({ rows, query });
  if (answered.rows !== rows) setAnswered({ rows, query });
  const answeredQuery = answered.query;

  const value = useMemo<MatchContext | null>(
    () =>
      fieldsOf && answeredQuery.trim()
        ? {
            query: answeredQuery,
            allSearched: serverRead,
            fieldsOf: (row) => fieldsOf(row as TData),
            columnShown: (column) => columnVisibility[column] !== false,
          }
        : null,
    [fieldsOf, answeredQuery, serverRead, columnVisibility]
  );

  return (
    <Searched query={query}>
      <MatchContext value={value}>{children}</MatchContext>
    </Searched>
  );
}

/** {@link hiddenMatch} for a row of the table around it, by the columns on show. */
export function useHiddenMatch(row: RowData): string | null {
  const match = use(MatchContext);
  if (!match) return null;
  return hiddenMatch(
    match.query,
    match.fieldsOf(row),
    ({ column }) => column !== undefined && match.columnShown(column),
    match.allSearched
  );
}

/** {@link hiddenMatch} for a phone card, which shows its own few texts and no columns. */
export function useCardHiddenMatch(): (
  row: RowData,
  shown: readonly (string | null | undefined)[]
) => string | null {
  const match = use(MatchContext);
  return useCallback(
    (row, shown) =>
      match &&
      hiddenMatch(
        match.query,
        match.fieldsOf(row),
        ({ text }) => text != null && shown.includes(text),
        match.allSearched
      ),
    [match]
  );
}

/** The quiet "in ISRC" beside a title. */
export function MatchNote({ children }: { children: string }) {
  return <span className="shrink-0 text-micro text-ink-soft">{children}</span>;
}
