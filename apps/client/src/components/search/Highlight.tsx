"use client";

import { tokenizeSearch } from "@/lib/search-scoring";
import { Fragment, createContext, use, type ReactNode } from "react";

const SearchedContext = createContext("");

/** Has every {@link Highlight} below mark the words of `query`. */
export function Searched({
  query,
  children,
}: {
  query: string | undefined;
  children: ReactNode;
}) {
  return <SearchedContext value={query ?? ""}>{children}</SearchedContext>;
}

/** `RegExp.escape`, which Safari before 18.2 does not have. */
const escapeRegExp = (text: string) =>
  text.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");

/** Text with the searched words marked in it, and plain where nothing is searched. */
export function Highlight({ children: text }: { children: string }) {
  const words = tokenizeSearch(use(SearchedContext));
  if (words.length === 0) return text;

  // Longest first, so "low" does not cut "lowland" short. Splitting on a
  // captured group leaves the matches at the odd places.
  const pattern = words
    .toSorted((a, b) => b.length - a.length)
    .map(escapeRegExp)
    .join("|");
  const parts = text.split(new RegExp(`(${pattern})`, "gi"));
  if (parts.length === 1) return text;

  let at = 0;
  const pieces = parts.map((part, index) => {
    const piece = { part, start: at, matched: index % 2 === 1 };
    at += part.length;
    return piece;
  });
  return pieces.map(({ part, start, matched }) =>
    matched ? (
      <mark
        key={`match-${start}`}
        className="rounded-[1px] bg-[color-mix(in_oklab,var(--art)_28%,transparent)] text-inherit"
      >
        {part}
      </mark>
    ) : (
      <Fragment key={`text-${start}`}>{part}</Fragment>
    )
  );
}
