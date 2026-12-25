"use client";

import { AppLink } from "@/components/navigation/AppLink";
import { ChevronRight, Search as SearchIcon } from "@backshelf/icons";
import { Input } from "@workspace/ui/components/input";
import { pluralizeCount } from "@workspace/session-diff/format";
import { CollapsibleSection } from "@workspace/ui/components/layout/collapsible-section";
import {
  Row,
  RowMain,
  RowMeta,
  RowTitle,
  Rows,
} from "@workspace/ui/components/layout/rows";
import { SectionHead } from "@workspace/ui/components/layout/section-head";
import { LABEL } from "@workspace/ui/lib/shell";
import { cn } from "@workspace/ui/lib/utils";
import { SETTINGS } from "@workspace/settings";
import { useMemo } from "react";
import type { HubSearchEntry, HubSearchPage } from "./layout";
import { searchPages, searchSettings } from "./search";
import { SettingRow } from "./SettingRow";

/** The hub's search box. Escape clears it. */
export function HubSearchField({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="relative">
      <SearchIcon
        aria-hidden
        className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-ink-faint"
      />
      <Input
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape" && value !== "") {
            event.preventDefault();
            onChange("");
          }
        }}
        placeholder="Search settings"
        aria-label="Search settings"
        autoComplete="off"
        spellCheck={false}
        className="pl-7"
      />
    </div>
  );
}

type ResultGroup = {
  id: string;
  section: string;
  group: string;
  groupHref: string;
  rows: HubSearchEntry[];
};

/** Matches in ranked order, gathered under the group each belongs to. */
function groupResults(matches: readonly HubSearchEntry[]): ResultGroup[] {
  const groups = new Map<string, ResultGroup>();
  for (const match of matches) {
    const id = match.groupHref;
    const group = groups.get(id) ?? {
      id,
      section: match.section,
      group: match.group,
      groupHref: match.groupHref,
      rows: [],
    };
    group.rows.push(match);
    groups.set(id, group);
  }
  return [...groups.values()];
}

/**
 * Splits matches into each setting's first row, in the order the sections are
 * listed (its reader's own before a project's or the instance's), and the
 * rows that set the same thing as a default for others.
 */
function splitDefaults(
  index: readonly HubSearchEntry[],
  matches: readonly HubSearchEntry[]
) {
  const first = new Map<string, HubSearchEntry>();
  for (const entry of index) {
    if (!first.has(entry.key)) first.set(entry.key, entry);
  }
  return {
    own: matches.filter((match) => first.get(match.key) === match),
    defaults: matches.filter((match) => first.get(match.key) !== match),
  };
}

function ResultGroups({
  groups,
  onClear,
  as,
}: {
  groups: readonly ResultGroup[];
  onClear: () => void;
  as?: "h2" | "h3";
}) {
  return groups.map((group) => (
    <section key={group.id} aria-label={`${group.group}, ${group.section}`}>
      <SectionHead
        as={as}
        action={
          <AppLink
            href={group.groupHref}
            onClick={onClear}
            className={cn(LABEL, "text-ink-faint motion-ink hover:text-ink")}
          >
            {group.section}
          </AppLink>
        }
      >
        {group.group}
      </SectionHead>
      <Rows>
        {group.rows.map(({ key, scope }) => (
          <SettingRow
            key={`${scope}:${key}`}
            definition={SETTINGS[key]}
            scope={scope}
          />
        ))}
      </Rows>
    </section>
  ));
}

/** The pages that match, each a link to it. */
function PageResults({
  pages,
  onClear,
}: {
  pages: readonly HubSearchPage[];
  onClear: () => void;
}) {
  return (
    <section aria-label="Pages">
      <SectionHead>Pages</SectionHead>
      <Rows>
        {pages.map((page) => (
          <Row
            key={page.href}
            as={AppLink}
            href={page.href}
            onClick={onClear}
            className="coarse:min-h-11"
          >
            <RowMain>
              <RowTitle>{page.label}</RowTitle>
              <RowMeta>
                {[page.section, page.page].filter(Boolean).join(" · ")}
              </RowMeta>
            </RowMain>
            <ChevronRight
              aria-hidden
              className="size-4 shrink-0 text-ink-faint"
            />
          </Row>
        ))}
      </Rows>
    </section>
  );
}

/** "2 pages and 1 setting match", or that nothing does. */
function summary(pages: number, settings: number): string {
  const parts = [
    ...(pages > 0 ? [pluralizeCount(pages, "page")] : []),
    ...(settings > 0 ? [pluralizeCount(settings, "setting")] : []),
  ];
  if (parts.length === 0) return "No settings match";
  return `${parts.join(" and ")} ${pages + settings === 1 ? "matches" : "match"}`;
}

/**
 * What the query matches across every section the caller can open: the pages,
 * as links, then the settings, live and editable where they stand, under
 * their group and the section it is in. A setting its reader can also set as
 * a default for others shows once, with those rows folded at the end.
 */
export function HubSearchResults({
  index,
  pages,
  query,
  onClear,
}: {
  index: readonly HubSearchEntry[];
  pages: readonly HubSearchPage[];
  query: string;
  onClear: () => void;
}) {
  const { own, defaults, count, defaultCount } = useMemo(() => {
    const split = splitDefaults(index, searchSettings(index, query));
    return {
      own: groupResults(split.own),
      defaults: groupResults(split.defaults),
      count: split.own.length,
      defaultCount: split.defaults.length,
    };
  }, [index, query]);
  const matchedPages = useMemo(() => searchPages(pages, query), [pages, query]);
  const nothing = count === 0 && matchedPages.length === 0;

  return (
    <div className="flex flex-col gap-11 pt-(--gutter)">
      <div className="flex flex-col items-start gap-2">
        <p role="status" className="text-small text-ink-soft">
          {summary(matchedPages.length, count)}
          <span className="text-ink"> “{query.trim()}”</span>
        </p>
        {nothing && (
          <button
            type="button"
            onClick={onClear}
            className="cursor-pointer text-small text-art underline-offset-4 hover:underline focus-visible:underline focus-visible:outline-hidden"
          >
            Clear the search
          </button>
        )}
      </div>
      {matchedPages.length > 0 && (
        <PageResults pages={matchedPages} onClear={onClear} />
      )}
      <ResultGroups groups={own} onClear={onClear} />
      {defaultCount > 0 && (
        <CollapsibleSection
          key={query.trim()}
          label="Also as a default for others"
          count={defaultCount}
          defaultOpen={false}
        >
          <div className="flex flex-col gap-8 pt-2">
            <ResultGroups groups={defaults} onClear={onClear} as="h3" />
          </div>
        </CollapsibleSection>
      )}
    </div>
  );
}
