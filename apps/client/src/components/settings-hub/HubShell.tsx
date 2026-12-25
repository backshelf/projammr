"use client";

import {
  Activity,
  useDeferredValue,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { HubNav, type HubNavSection, type HubPlace } from "./HubNav";
import { HubSearchField, HubSearchResults } from "./HubSearch";
import type { HubSearchEntry, HubSearchPage } from "./layout";

/** How long a row a `#<key>` link lands on stays marked. */
const TARGET_MARK_MS = 1600;

/** The row key a URL's hash names; a malformed escape names none. */
function rowKeyOf(hash: string): string {
  try {
    return decodeURIComponent(hash.slice(1));
  } catch {
    return "";
  }
}

/**
 * The hub around a section's page: the search and the nav in a column on the
 * left, the page on the right; on a phone the two stack, search first. While
 * the search holds a query its results stand in for the page, which keeps its
 * state underneath.
 *
 * On arrival it brings the page's target into view: the row a `#<key>` names,
 * marked for a moment (a machine's row, `#machine-<id>`, also takes focus).
 */
export function HubShell({
  sections,
  place,
  index,
  pages,
  children,
}: {
  sections: readonly HubNavSection[];
  place: HubPlace;
  index: readonly HubSearchEntry[];
  pages: readonly HubSearchPage[];
  children: ReactNode;
}) {
  const [query, setQuery] = useState("");
  const placeKey = `${place.section}:${place.entry}`;
  const [seenPlace, setSeenPlace] = useState(placeKey);
  if (seenPlace !== placeKey) {
    setSeenPlace(placeKey);
    setQuery("");
  }
  // A long list re-renders on every keystroke otherwise; the box keeps up
  // with typing and the results follow.
  const deferred = useDeferredValue(query);
  const searching = deferred.trim() !== "";

  const contentRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let markedRow: HTMLElement | null = null;
    let observer: MutationObserver | null = null;

    const clearMark = () => {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
      if (markedRow) {
        markedRow.removeAttribute("data-target");
        markedRow = null;
      }
    };

    const stopObserving = () => {
      observer?.disconnect();
      observer = null;
    };

    const focusHashTarget = (): boolean => {
      const key = rowKeyOf(window.location.hash);
      const row = key === "" ? null : document.getElementById(key);
      const machine = row?.hasAttribute("data-machine-row") ?? false;
      if (row && (machine || row.hasAttribute("data-setting-row"))) {
        clearMark();
        row.scrollIntoView({ block: "center" });
        // Focus lets a keyboard or screen reader user land on the machine
        // rather than at the top of the page.
        if (machine) row.focus({ preventScroll: true });
        row.setAttribute("data-target", "");
        markedRow = row;
        timer = setTimeout(() => {
          row.removeAttribute("data-target");
          if (markedRow === row) markedRow = null;
          timer = undefined;
        }, TARGET_MARK_MS);
        return true;
      }
      return false;
    };

    const applyHash = () => {
      stopObserving();
      if (rowKeyOf(window.location.hash) === "" || focusHashTarget()) return;
      const root = contentRef.current;
      if (!root) return;
      // The page may still be streaming in.
      observer = new MutationObserver(() => {
        if (focusHashTarget()) stopObserving();
      });
      observer.observe(root, { childList: true, subtree: true });
    };

    applyHash();
    window.addEventListener("hashchange", applyHash);
    return () => {
      window.removeEventListener("hashchange", applyHash);
      stopObserving();
      clearMark();
    };
  }, [placeKey]);

  return (
    <div className="mx-auto grid w-full max-w-[68rem] grid-cols-[12rem_minmax(0,1fr)] items-start gap-x-12 phone:grid-cols-1">
      <aside className="sticky top-0 flex flex-col gap-6 pt-(--gutter) phone:static phone:gap-4">
        <HubSearchField value={query} onChange={setQuery} />
        <HubNav
          sections={sections}
          place={place}
          onNavigate={() => setQuery("")}
        />
      </aside>
      <div ref={contentRef} className="flex min-w-0 flex-col gap-11 pb-11">
        <Activity mode={searching ? "hidden" : "visible"}>{children}</Activity>
        {searching && (
          <HubSearchResults
            index={index}
            pages={pages}
            query={deferred}
            onClear={() => setQuery("")}
          />
        )}
      </div>
    </div>
  );
}
