"use client";

import {
  NOTEBOOK_SCOPE,
  type NotebookSurface,
} from "@/components/commands/notebook";
import { useCommandScope } from "@/components/commands/provider";
import { ReadErrorState } from "@/components/feedback/ReadErrorState";
import { AppLink } from "@/components/navigation/AppLink";
import { useNotebook } from "@/components/notebook/NotebookShell";
import { Highlight, Searched } from "@/components/search/Highlight";
import { useDebouncedRead } from "@/hooks/use-debounced-read";
import { searchNoteLines } from "@/lib/notes-client";
import { holdKeyboard } from "@/lib/hold-keyboard";
import {
  hrefFromParsedRoute,
  NEW_NOTE_HREF,
  NOTES_TRASH_HREF,
  noteHref,
  noteIdFromPath,
  noteMatches,
  noteTitle,
} from "@/lib/utils";
import { useFormat } from "@workspace/ui/components/format-provider";
import { Notebook as NotebookIcon } from "@backshelf/icons";
import type { NoteSummary } from "@workspace/api/api";
import { Button } from "@workspace/ui/components/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@workspace/ui/components/empty";
import { Input } from "@workspace/ui/components/input";
import { PageHead } from "@workspace/ui/components/layout/page-head";
import {
  Row,
  RowMain,
  RowMeta,
  RowTitle,
  Rows,
} from "@workspace/ui/components/layout/rows";
import { StatusChip } from "@workspace/ui/components/status-chip";
import { LABEL } from "@workspace/ui/lib/shell";
import { cn } from "@workspace/ui/lib/utils";
import { useLatestRef } from "@workspace/ui/hooks/use-latest-ref";
import { usePathname, useRouter } from "next/navigation";
import { useMemo, useRef, useState } from "react";

/** Outside a `NotebookShell` there is no list — one identity, so no re-render. */
const NO_NOTES: NoteSummary[] = [];

/** The line each note answers the filter with, by note id; null with none read. */
type NoteLines = ReadonlyMap<number, string> | null;

/** The notebook's left pane: every note the signed-in user has written. */
export function NoteList() {
  const notebook = useNotebook();
  const summaries = notebook?.summaries ?? NO_NOTES;
  const loadError = notebook?.loadError ?? null;
  const pathname = usePathname();
  const selectedId = noteIdFromPath(pathname);
  const router = useRouter();
  const [query, setQuery] = useState("");

  // Only the server can read a whole note; the opening lines answer at once.
  const q = query.trim();
  const { data: lines, settled } = useDebouncedRead(
    q.length > 1 ? q : null,
    searchNoteLines
  );
  const matches = useMemo(
    () =>
      summaries.filter((note) => noteMatches(note, q) || lines?.has(note.id)),
    [summaries, q, lines]
  );

  const pinned = matches.filter((note) => note.pinned);
  const rest = matches.filter((note) => !note.pinned);

  // The keys read the latest render, so the surface changes only when what
  // they can do does.
  const filterRef = useRef<HTMLInputElement>(null);
  const moves = useLatestRef({
    step: (delta: 1 | -1) => {
      const visible = [...pinned, ...rest];
      const at = visible.findIndex((note) => note.id === selectedId);
      const next =
        at === -1
          ? visible[delta === 1 ? 0 : visible.length - 1]
          : visible[Math.min(Math.max(at + delta, 0), visible.length - 1)];
      if (next && next.id !== selectedId) router.push(noteHref(next.id));
    },
    focusFilter: () => filterRef.current?.focus(),
  });
  const canStep = matches.length > 0;
  const hasFilter = summaries.length > 0;
  const surface = useMemo<NotebookSurface>(
    () => ({
      step: canStep ? (delta) => moves.current.step(delta) : null,
      focusFilter: hasFilter ? () => moves.current.focusFilter() : null,
    }),
    [moves, canStep, hasFilter]
  );
  useCommandScope(NOTEBOOK_SCOPE, surface, true);

  return (
    <div
      className={
        "flex min-h-full flex-col gap-4 px-(--gutter) pb-[calc(2rem+var(--dock,0px)+var(--keyboard,0px))]"
      }
    >
      {/* An empty notebook offers New once, in its empty state. */}
      <PageHead
        size={"subtitle"}
        title={"Notebook"}
        action={summaries.length > 0 ? <NewNoteButton /> : undefined}
      />

      {loadError !== null ? (
        <ReadErrorState
          variant="compact"
          title="Couldn't load your notes from the server."
          detail="Your saved notes are safe. Retry when your connection stabilizes."
        />
      ) : summaries.length === 0 ? (
        <Empty className={"px-0"}>
          <EmptyHeader>
            <EmptyMedia variant={"icon"}>
              <NotebookIcon />
            </EmptyMedia>
            <EmptyTitle>No notes yet</EmptyTitle>
            <EmptyDescription>
              Write lyrics here, then link them to a track when they&rsquo;re
              ready
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <NewNoteButton />
          </EmptyContent>
        </Empty>
      ) : (
        <>
          <Input
            ref={filterRef}
            aria-label={"Filter notes"}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={"Filter notes…"}
            className={"md:text-small"}
          />
          <p
            role="status"
            aria-live="polite"
            className={
              matches.length === 0
                ? "py-6 text-center text-small text-ink-soft"
                : "sr-only"
            }
          >
            {matches.length === 0 && settled
              ? "Nothing matches your search."
              : null}
          </p>
          <Searched query={q}>
            {matches.length === 0 ? null : pinned.length > 0 ? (
              <>
                <NoteSection
                  label={"Pinned"}
                  notes={pinned}
                  lines={lines}
                  selectedId={selectedId}
                />
                <NoteSection
                  label={"Notes"}
                  notes={rest}
                  lines={lines}
                  selectedId={selectedId}
                />
              </>
            ) : (
              <NoteRows notes={rest} lines={lines} selectedId={selectedId} />
            )}
          </Searched>
        </>
      )}

      <AppLink
        href={NOTES_TRASH_HREF}
        aria-current={pathname === NOTES_TRASH_HREF ? "page" : undefined}
        className={cn(
          LABEL,
          "mt-auto flex min-h-8 items-center self-start text-ink-soft motion-ink hover:text-ink aria-[current=page]:text-ink coarse:min-h-11"
        )}
      >
        Recently deleted
      </AppLink>
    </div>
  );
}

function NewNoteButton() {
  return (
    <Button variant={"ghost"} size={"sm"} asChild>
      <AppLink href={NEW_NOTE_HREF} onClick={holdKeyboard}>
        New
      </AppLink>
    </Button>
  );
}

function NoteSection({
  label,
  notes,
  lines,
  selectedId,
}: {
  label: string;
  notes: NoteSummary[];
  lines: NoteLines;
  selectedId: number | null;
}) {
  if (notes.length === 0) return null;

  return (
    <div>
      <h2 className={cn(LABEL, "mb-1 flex items-center gap-1.5 text-ink-soft")}>
        <span aria-hidden="true" className="text-art">
          +
        </span>
        <span>{label}</span>
        <span
          aria-hidden="true"
          className="font-mono text-ink-faint tabular-nums"
        >
          {"// "}
          {notes.length}
        </span>
      </h2>
      <NoteRows notes={notes} lines={lines} selectedId={selectedId} />
    </div>
  );
}

function NoteRows({
  notes,
  lines,
  selectedId,
}: {
  notes: NoteSummary[];
  lines: NoteLines;
  selectedId: number | null;
}) {
  return (
    <Rows>
      {notes.map((note) => (
        <NoteRow
          key={note.id}
          note={note}
          line={lines?.get(note.id)}
          selected={note.id === selectedId}
        />
      ))}
    </Rows>
  );
}

/**
 * The row is the note's link, stretched over the whole row from its title so
 * the linked track's chip can be a second link — to the track's page — without
 * one anchor sitting inside another.
 */
function NoteRow({
  note,
  line,
  selected,
}: {
  note: NoteSummary;
  /** The line the filter matched, shown in place of the preview. */
  line: string | undefined;
  selected: boolean;
}) {
  const format = useFormat();
  const text = line && line !== note.title ? line : note.preview;

  return (
    <Row
      className={cn(
        "relative",
        selected && "bg-[color-mix(in_oklab,var(--ink)_4%,transparent)]"
      )}
    >
      <RowMain>
        <AppLink
          href={noteHref(note.id)}
          aria-current={selected ? "page" : undefined}
          className={"block min-w-0 after:absolute after:inset-0"}
        >
          <RowTitle
            title={noteTitle(note.title)}
            className={cn(!note.title && "text-ink-soft italic")}
          >
            <Highlight>{noteTitle(note.title)}</Highlight>
          </RowTitle>
        </AppLink>
        <div className={"mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1"}>
          <RowMeta className={"min-w-0 flex-1"}>
            <span className="font-mono tabular-nums">
              {format.relative(note.updatedAt)}
            </span>
            {text && (
              <>
                {" · "}
                <Highlight>{text}</Highlight>
              </>
            )}
          </RowMeta>
          {note.track && (
            <StatusChip
              flag
              colour={"var(--ink-soft)"}
              className={"relative z-10 max-w-36 shrink-0"}
            >
              <AppLink
                href={hrefFromParsedRoute(
                  { kind: "track", trackId: note.track.id },
                  note.track.projectId
                )}
                title={note.track.title}
                className={"min-w-0 truncate hover:underline"}
              >
                {note.track.title}
              </AppLink>
            </StatusChip>
          )}
        </div>
      </RowMain>
    </Row>
  );
}
