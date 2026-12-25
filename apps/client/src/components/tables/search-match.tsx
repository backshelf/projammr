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
 * Where a row matched when the reader cannot see it: "notes", "ISRC". Each
 * searched word is looked for among the shown fields first, then the hidden
 * ones the row carries. A word in none of them matched the notes, the one
 * searched field a listing leaves out. `null` when every word is on show.
 */
export function hiddenMatch(
  query: string,
  fields: readonly SearchedField[],
  isShown: (field: SearchedField) => boolean
): string | null {
  const labels = new Set<string>();
  for (const word of tokenizeSearch(query)) {
    const holding = fields.filter(({ text }) =>
      text?.toLowerCase().includes(word)
    );
    if (holding.some(isShown)) continue;
    labels.add(holding[0]?.label ?? "notes");
  }
  return labels.size > 0 ? [...labels].join(", ") : null;
}

type MatchContext = {
  query: string;
  fieldsOf: (row: RowData) => readonly SearchedField[];
  columnShown: (column: string) => boolean;
};

const MatchContext = createContext<MatchContext | null>(null);

/**
 * Has a table's cells mark the searched words and its rows say where a match
 * they do not show is. `query` is what the reader has typed; the rows of a
 * server-read table answer it a moment later, so their notes keep to the query
 * that was typed when `rows` last changed.
 */
export function TableSearchMatches<TData extends RowData>({
  query,
  rows,
  fieldsOf,
  columnVisibility,
  children,
}: {
  query: string;
  rows: readonly TData[];
  fieldsOf: ((row: TData) => readonly SearchedField[]) | undefined;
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
            fieldsOf: (row) => fieldsOf(row as TData),
            columnShown: (column) => columnVisibility[column] !== false,
          }
        : null,
    [fieldsOf, answeredQuery, columnVisibility]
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
    ({ column }) => column !== undefined && match.columnShown(column)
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
        ({ text }) => text != null && shown.includes(text)
      ),
    [match]
  );
}

/** The quiet "in notes" beside a title. */
export function MatchNote({ where }: { where: string }) {
  return <span className="shrink-0 text-micro text-ink-soft">in {where}</span>;
}
