"use client";

import { AppLink } from "@/components/navigation/AppLink";
import { entityModule } from "@/entities";
import { clientGetProjectFeed } from "@/lib/client-api";
import { commentHref } from "@/lib/comment-href";
import { hrefFromParsedRoute } from "@/lib/utils";
import type {
  EntityKind,
  FeedChange,
  FeedEntry,
  ProjectFeed,
} from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";
import { pluralizeCount } from "@workspace/session-diff/format";
import { Button } from "@workspace/ui/components/button";
import {
  Collapsible,
  CollapsibleChevron,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@workspace/ui/components/collapsible";
import { useFormat } from "@workspace/ui/components/format-provider";
import { NativeSelect } from "@workspace/ui/components/native-select";
import { formatTimecode } from "@workspace/ui/lib/format";
import { keyedByContent } from "@workspace/ui/lib/keyed";
import { type ReactNode, useRef, useState } from "react";
import { Chronology, ChronologyEntry } from "./Chronology";
import {
  type ActivityVocabularies,
  type Clause,
  clausesOf,
  type WordingContext,
} from "./wording";

export type { ActivityVocabularies } from "./wording";

/** What the feed can be narrowed to; "all" is no narrowing. */
type FeedKind = "work" | FeedCategory;
type FeedCategory = "created" | "updated" | "comments" | "archived" | "deleted";

const KIND_LABELS: Record<FeedKind, string> = {
  work: "Saves and versions",
  created: "Created",
  updated: "Updates",
  comments: "Comments",
  archived: "Archived",
  deleted: "Deleted",
};

/** What a set is called where people read it; the rest are their own kinds. */
const NOUN: Record<EntityKind, string> = {
  project: "project",
  collection: "collection",
  track: "track",
  session: "set",
};

/** Every action that has no fields of its own to word. */
const VERB: Record<FeedChange["action"], string> = {
  created: "created",
  updated: "updated",
  deleted: "deleted",
  restored: "restored",
  commented: "commented on",
  archived: "archived",
  unarchived: "unarchived",
  resolved: "resolved a comment on",
  reopened: "reopened a comment on",
};

const LINK_CLASS =
  "underline decoration-rule-strong underline-offset-2 motion-ink hover:text-ink hover:decoration-ink";

const hrefOf = (entry: FeedEntry, projectId: number): string | undefined =>
  !entry.entityName || (entry.kind === "change" && entry.action === "deleted")
    ? undefined
    : hrefFromParsedRoute(
        entityModule(entry.entityType).pageRoute(entry.entityId, {}),
        projectId
      );

/** The thing an entry is about, linked while it is still there to open. */
function Subject({
  entry,
  href,
}: {
  entry: FeedEntry;
  href: string | undefined;
}) {
  const noun = NOUN[entry.entityType];
  if (!entry.entityName) {
    return entry.kind === "change" && entry.action === "deleted" ? (
      <>a {noun}</>
    ) : (
      <>a {noun} since deleted</>
    );
  }
  return (
    <>
      the {noun}{" "}
      {href ? (
        <AppLink href={href} className={LINK_CLASS}>
          {entry.entityName}
        </AppLink>
      ) : (
        entry.entityName
      )}
    </>
  );
}

const DETAIL = "mt-[0.1875rem] block text-ink-soft";

/** The names behind "added 4 tracks", folded until asked for. */
function Counted({ noun, names }: NonNullable<Clause["counted"]>) {
  return (
    <Collapsible defaultOpen={false}>
      <CollapsibleTrigger className="flex items-center gap-1.5 text-ink-soft motion-ink hover:text-ink coarse:min-h-11">
        <CollapsibleChevron />
        Show the {noun}s
      </CollapsibleTrigger>
      <CollapsibleContent>
        <ul className="list-none py-1 pl-4.5 text-ink-soft">
          {keyedByContent(names, (name) => name).map(({ key, item }) => (
            <li key={key}>{item || `A ${noun} since deleted`}</li>
          ))}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  );
}

const versionNames = (versions: number[]) =>
  `new version${versions.length === 1 ? "" : "s"} ${versions.map((v) => `v${v}`).join(", ")}`;

/** "Low Tide: 16 saves, new version v9 from Priya" */
function WorkSentence({
  entry,
  href,
}: {
  entry: Extract<FeedEntry, { kind: "work" }>;
  href: string | undefined;
}) {
  const did = [
    entry.saves > 0 && pluralizeCount(entry.saves, "save"),
    entry.versions.length > 0 &&
      [versionNames(entry.versions), entry.addedBy.join(" and ")]
        .filter(Boolean)
        .join(" from "),
  ].filter(Boolean);
  return (
    <>
      {href ? (
        <AppLink href={href} className={LINK_CLASS}>
          {entry.entityName}
        </AppLink>
      ) : (
        entry.entityName
      )}
      : {did.join(", ")}
    </>
  );
}

function ChangeSentence({
  entry,
  href,
  projectId,
  context,
}: {
  entry: FeedChange;
  href: string | undefined;
  projectId: number;
  context: WordingContext;
}) {
  const name = <bdi>{entry.user?.name ?? "Someone"}</bdi>;
  // Guests name themselves, so the word that marks one leads the line.
  const who = entry.comment?.fromGuest ? <>Guest {name}</> : name;
  const clauses =
    entry.action === "updated" ? clausesOf(entry.changes, context) : [];
  const only: Clause | undefined =
    clauses.length === 1 ? clauses[0] : undefined;

  // Nothing links to a comment once what it is about is gone.
  const said = entry.comment;
  const saidHref =
    href && said && entry.commentId !== null
      ? commentHref(
          projectId,
          {
            type: entry.entityType,
            id: entry.entityId,
            version: said.version,
            positionMs: said.positionMs,
          },
          entry.commentId
        )
      : href;
  let at: ReactNode = null;
  if (said?.positionMs != null) {
    const time = formatTimecode(said.positionMs);
    at = (
      <>
        {" "}
        at{" "}
        {saidHref ? (
          <AppLink href={saidHref} className={LINK_CLASS}>
            {time}
          </AppLink>
        ) : (
          time
        )}
      </>
    );
  }

  return (
    <>
      {who} {only ? only.before : VERB[entry.action]}{" "}
      <Subject entry={entry} href={href} />
      {only?.after && <> {only.after}</>}
      {said?.version != null && ` v${said.version}`}
      {at}
      {said && (
        <span className="mt-[0.1875rem] block border-l border-rule-strong pl-2.5 text-ink-soft">
          {saidHref ? (
            <AppLink href={saidHref} className="motion-ink hover:text-ink">
              {said.excerpt}
            </AppLink>
          ) : (
            said.excerpt
          )}
        </span>
      )}
      {only?.counted && <Counted {...only.counted} />}
      {!only &&
        clauses.map((clause) => (
          <div key={clause.line}>
            <span className={DETAIL}>{clause.line}</span>
            {clause.counted && <Counted {...clause.counted} />}
          </div>
        ))}
    </>
  );
}

const keyOf = (entry: FeedEntry) =>
  entry.kind === "change"
    ? `change:${entry.id}`
    : `work:${entry.entityType}:${entry.entityId}:${entry.day}`;

/** `page` with `held`'s entries under it, those it repeats left out. */
function onTopOf(page: ProjectFeed, held: ProjectFeed): ProjectFeed {
  const fresh = new Set(page.entries.map(keyOf));
  const rest = held.entries.filter((entry) => !fresh.has(keyOf(entry)));
  // With nothing shared there may be entries between the two that neither has.
  if (rest.length === held.entries.length) return page;
  return {
    entries: [...page.entries, ...rest],
    names: { ...held.names, ...page.names },
    next: rest.length > 0 ? held.next : page.next,
  };
}

const OLDER_PAGE = 20;

/**
 * What happened, newest first, as sentences: who did what to which track, with a
 * comment's own words under it, and a day's saves and new versions on a track as
 * one line. It opens on `feed`, the page the server read, and asks for older
 * entries and other kinds itself. A refresh puts what is new on top and leaves
 * what the reader had loaded where it was.
 */
export function ActivityList({
  feed,
  projectId,
  entityType,
  entityId,
  vocabularies = {},
  excerpt = false,
}: {
  feed: ProjectFeed;
  projectId: number;
  /** The one entity the feed is about, when it is not the whole project's. */
  entityType?: EntityKind;
  entityId?: number;
  vocabularies?: ActivityVocabularies;
  /** Shows `feed` alone, with no filter and nothing older to load. */
  excerpt?: boolean;
}) {
  const format = useFormat();
  const [kind, setKind] = useState<FeedKind | "all">("all");
  const [held, setHeld] = useState(feed);
  const [opened, setOpened] = useState(feed);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  /** The read whose answer is wanted; an earlier one's is dropped. */
  const askedRef = useRef(0);

  if (opened !== feed) {
    setOpened(feed);
    if (kind === "all") setHeld(onTopOf(feed, held));
  }

  const read = async (wanted: FeedKind | "all", before?: string) => {
    const ask = ++askedRef.current;
    setLoading(true);
    setFailed(false);
    const page = await clientGetProjectFeed(projectId, {
      entityType,
      entityId,
      kind: wanted === "all" ? undefined : wanted,
      before,
      limit: OLDER_PAGE,
      tz: format.timeZone,
    }).catch(() => null);
    if (ask !== askedRef.current) return;
    setLoading(false);
    if (page === null || isActionError(page)) {
      setFailed(true);
      return;
    }
    setHeld((current) =>
      before === undefined
        ? page
        : {
            entries: [
              ...current.entries,
              ...page.entries.filter(
                (entry) =>
                  !current.entries.some((one) => keyOf(one) === keyOf(entry))
              ),
            ],
            names: { ...current.names, ...page.names },
            next: page.next,
          }
    );
  };

  const context: WordingContext = { vocabularies, names: held.names, format };
  // Saves and versions belong to tracks and sets.
  const kinds = (Object.keys(KIND_LABELS) as FeedKind[]).filter(
    (one) =>
      one !== "work" ||
      (entityType !== "collection" && entityType !== "project")
  );

  return (
    <div className="flex flex-col gap-3">
      {!excerpt && (
        <div className="flex items-center gap-2">
          <NativeSelect
            value={kind}
            onChange={(event) => {
              const next = event.target.value as FeedKind | "all";
              setKind(next);
              void read(next);
            }}
            aria-label="Filter activity"
            className="h-7 px-2 text-micro"
          >
            <option value="all">Latest activity</option>
            {kinds.map((one) => (
              <option key={one} value={one}>
                {KIND_LABELS[one]}
              </option>
            ))}
          </NativeSelect>
        </div>
      )}
      <div aria-busy={loading}>
        <Chronology>
          {held.entries.map((entry) => {
            const href = hrefOf(entry, projectId);
            return (
              <ChronologyEntry
                key={keyOf(entry)}
                at={entry.createdAt}
                format={format}
              >
                {entry.kind === "work" ? (
                  <WorkSentence entry={entry} href={href} />
                ) : (
                  <ChangeSentence
                    entry={entry}
                    href={href}
                    projectId={projectId}
                    context={context}
                  />
                )}
              </ChronologyEntry>
            );
          })}
        </Chronology>
        {held.entries.length === 0 && !loading && !failed && (
          <p className="text-micro text-ink-soft">Nothing like that yet</p>
        )}
      </div>
      {failed && (
        <p role="alert" className="text-micro text-ink-soft">
          Couldn&apos;t load activity
        </p>
      )}
      {!excerpt && (failed || held.next !== null) && (
        <div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={loading}
            onClick={() => void read(kind, held.next ?? undefined)}
            className="text-micro text-ink-soft hover:text-ink"
          >
            {failed ? "Try again" : loading ? "Loading…" : "Show older"}
          </Button>
        </div>
      )}
    </div>
  );
}
