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

/** Text with the searched words marked in it, and plain where nothing is searched. */
export function Highlight({ children: text }: { children: string }) {
  const words = tokenizeSearch(use(SearchedContext));
  if (words.length === 0) return text;

  // Longest first, so "low" does not cut "lowland" short. Splitting on a
  // captured group leaves the matches at the odd places.
  const pattern = words
    .toSorted((a, b) => b.length - a.length)
    .map((word) => RegExp.escape(word))
    .join("|");
  const parts = text.split(new RegExp(`(${pattern})`, "gi"));
  if (parts.length === 1) return text;

  return parts.map((part, index) =>
    index % 2 === 1 ? (
      <mark
        key={index}
        className="rounded-[1px] bg-[color-mix(in_oklab,var(--art)_28%,transparent)] text-inherit"
      >
        {part}
      </mark>
    ) : (
      <Fragment key={index}>{part}</Fragment>
    )
  );
}
