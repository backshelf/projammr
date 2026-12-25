"use client";

import { CustomFieldChange } from "@/components/activity/CustomFieldChange";
import { commentHref } from "@/lib/comment-href";
import { AppLink } from "@/components/navigation/AppLink";
import { entityModule } from "@/entities";
import { customFieldIdOf, isCustomFieldKey } from "@/fields/custom-field";
import { hrefFromParsedRoute } from "@/lib/utils";
import { Button } from "@workspace/ui/components/button";
import { useFormat } from "@workspace/ui/components/format-provider";
import { NativeSelect } from "@workspace/ui/components/native-select";
import { formatTimecode } from "@workspace/ui/lib/format";
import type { Formatters } from "@workspace/ui/lib/formatters";
import type { Activity, CustomField } from "@workspace/api/api";
import { type ReactNode, useMemo, useState } from "react";
import { Chronology, ChronologyEntry } from "./Chronology";

const ACTION_VERB: Record<Activity["action"], string> = {
  created: "created",
  updated: "updated",
  deleted: "deleted",
  commented: "commented on",
  archived: "archived",
  unarchived: "unarchived",
  resolved: "resolved a comment on",
  reopened: "reopened a comment on",
};

type FieldChange = { from: unknown; to: unknown };

/** Fields whose before/after is noise in a feed — timestamps, serialized
 * rich-text blobs, and internal ids. */
const HIDDEN_FIELDS = new Set([
  "updatedAt",
  "createdAt",
  "notes",
  "description",
]);

type Named = { id: number; name: string };

/** The project vocabularies an activity row's id fields are named from. */
export type ActivityVocabularies = {
  statuses?: Named[];
  priorityLevels?: Named[];
  /** The project's custom fields, which name a `cf_<id>` change and type its values. */
  customFields?: CustomField[];
};

/** The fields that hold a vocabulary id, and the vocabulary that names it. */
const NAMED_BY: Record<string, keyof ActivityVocabularies> = {
  statusId: "statuses",
  priorityId: "priorityLevels",
};

/** The names the feed prints for the fields the server records under an id key. */
const FIELD_LABEL: Record<string, string> = {
  statusId: "Status",
  priorityId: "Priority",
};

/**
 * A change's value as the feed prints it. An id the vocabulary still has
 * prints as its name; one it has lost (a deleted level or status) prints as
 * the id, the only thing left to show.
 */
function displayValue(value: unknown, names?: readonly Named[]): string {
  if (value === null || value === undefined || value === "") return "—";
  const named = names?.find((entry) => entry.id === value);
  if (named) return named.name;
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  if (Array.isArray(value)) return value.join(", ");
  return JSON.stringify(value);
}

function FieldRow({
  field,
  change,
  vocabularies,
}: {
  field: string;
  change: FieldChange;
  vocabularies: ActivityVocabularies;
}) {
  const vocabulary = NAMED_BY[field];
  const names = vocabulary ? vocabularies[vocabulary] : undefined;
  return (
    <span className="mt-[0.1875rem] block text-ink-soft">
      {FIELD_LABEL[field] ?? field}:{" "}
      <span className="text-ink-soft">{displayValue(change.from, names)}</span>{" "}
      → <span className="text-ink">{displayValue(change.to, names)}</span>
    </span>
  );
}

function detail(
  entry: Activity,
  vocabularies: ActivityVocabularies,
  projectId?: number
): ReactNode {
  if (entry.comment) {
    const href = commentHrefFor(entry, projectId);
    return (
      <span className="mt-[0.1875rem] block border-l border-rule-strong pl-2.5 text-ink-soft">
        {href ? (
          <AppLink href={href} className="motion-ink hover:text-ink">
            {entry.comment.excerpt}
          </AppLink>
        ) : (
          entry.comment.excerpt
        )}
      </span>
    );
  }

  if (entry.action !== "updated" || !entry.changes) return null;

  const entries = Object.entries(entry.changes).filter(
    ([field]) => !HIDDEN_FIELDS.has(field)
  ) as [string, FieldChange][];
  if (entries.length === 0) return null;

  // A single status change is the common case — render it as a bare from → to
  // transition without the field label.
  const status = entries.find(([field]) => field === "statusId");
  if (entries.length === 1 && status) {
    const names = vocabularies.statuses;
    return (
      <span className="mt-[0.1875rem] block text-ink-soft">
        <span className="text-ink-soft">
          {displayValue(status[1].from, names)}
        </span>{" "}
        → <span className="text-ink">{displayValue(status[1].to, names)}</span>
      </span>
    );
  }

  return (
    <>
      {entries.map(([field, change]) =>
        isCustomFieldKey(field) ? (
          <CustomFieldChange
            key={field}
            fieldKey={field}
            field={vocabularies.customFields?.find(
              (f) => f.id === customFieldIdOf(field)
            )}
            from={change.from}
            to={change.to}
          />
        ) : (
          <FieldRow
            key={field}
            field={field}
            change={change}
            vocabularies={vocabularies}
          />
        )
      )}
    </>
  );
}

const ACTIVITY_LINK_CLASS =
  "underline decoration-rule-strong underline-offset-2 motion-ink hover:text-ink hover:decoration-ink";

function entityHrefFor(
  entry: Activity,
  projectId?: number
): string | undefined {
  if (entry.action === "deleted" || !entry.entityName) return undefined;
  const targetProjectId = projectId ?? entry.projectId;
  if (!targetProjectId) return undefined;
  const mod = entityModule(entry.entityType);
  return hrefFromParsedRoute(
    mod.pageRoute(entry.entityId, {}),
    targetProjectId
  );
}

/** Where the entry's comment is read, while it and what it is about still exist. */
function commentHrefFor(
  entry: Activity,
  projectId?: number
): string | undefined {
  const inProject = projectId ?? entry.projectId;
  if (!inProject || entry.commentId == null || !entry.entityName) {
    return undefined;
  }
  return commentHref(
    inProject,
    {
      type: entry.entityType,
      id: entry.entityId,
      version: entry.comment?.version,
      positionMs: entry.comment?.positionMs,
    },
    entry.commentId
  );
}

function headline(entry: Activity, projectId?: number): ReactNode {
  const name = <bdi>{entry.user?.name ?? "Someone"}</bdi>;
  // Guests name themselves, so the word that marks one leads the line.
  const who = entry.comment?.fromGuest ? <>Guest {name}</> : name;
  const href = entityHrefFor(entry, projectId);
  // A deleted entity has no row left to name, so it stays plain text.
  const what: ReactNode = entry.entityName ? (
    <>
      {entry.entityType}{" "}
      {href ? (
        <AppLink href={href} className={ACTIVITY_LINK_CLASS}>
          {entry.entityName}
        </AppLink>
      ) : (
        entry.entityName
      )}
    </>
  ) : (
    `${entry.entityType} #${entry.entityId}`
  );

  // A comment on a version says which and where: "v3 at 1:52", linking to the
  // comment when the target entity still exists.
  const version = entry.comment?.version;
  const commentAt = commentHrefFor(entry, projectId) ?? href;
  const at: ReactNode =
    entry.comment?.positionMs != null ? (
      <>
        {" "}
        at{" "}
        {commentAt ? (
          <AppLink href={commentAt} className={ACTIVITY_LINK_CLASS}>
            {formatTimecode(entry.comment.positionMs)}
          </AppLink>
        ) : (
          formatTimecode(entry.comment.positionMs)
        )}
      </>
    ) : null;

  return (
    <>
      {who} {ACTION_VERB[entry.action]} {what}
      {version != null && ` v${version}`}
      {at}
    </>
  );
}

type ActivityFilter =
  "all" | "created" | "updated" | "comments" | "archived" | "deleted";

function activityCategory(
  action: Activity["action"]
): Exclude<ActivityFilter, "all"> {
  switch (action) {
    case "commented":
    case "resolved":
    case "reopened":
      return "comments";
    case "archived":
    case "unarchived":
      return "archived";
    case "created":
      return "created";
    case "updated":
      return "updated";
    case "deleted":
      return "deleted";
  }
}

const FILTER_LABELS: Record<Exclude<ActivityFilter, "all">, string> = {
  created: "Created",
  updated: "Updates",
  comments: "Comments",
  archived: "Archived",
  deleted: "Deleted",
};

const DEFAULT_PAGE_SIZE = 15;

/**
 * Activity rows, in the order given. Each row keeps the detail of what
 * changed: the name of the entity it describes, field before/after values,
 * status transitions as `from → to`, and an excerpt of the comment a
 * `commented` row quotes. A status or priority change records ids, which
 * print as names from `vocabularies` when it holds them. `format` is the
 * viewer's formatter set; when omitted it falls back to `useFormat()`.
 */
export function ActivityList({
  rows,
  format: formatProp,
  projectId,
  vocabularies = {},
  pageSize = DEFAULT_PAGE_SIZE,
  filterable = true,
}: {
  rows: Activity[];
  format?: Formatters;
  projectId?: number;
  vocabularies?: ActivityVocabularies;
  pageSize?: number;
  /** Offers the kinds of activity as a filter; a short excerpt goes without. */
  filterable?: boolean;
}) {
  const contextFormat = useFormat();
  const format = formatProp ?? contextFormat;
  const [filter, setFilter] = useState<ActivityFilter>("all");
  const [visibleCount, setVisibleCount] = useState(pageSize);

  const categories = useMemo(() => {
    const present = new Set<Exclude<ActivityFilter, "all">>();
    for (const entry of rows) present.add(activityCategory(entry.action));
    return (
      ["created", "updated", "comments", "archived", "deleted"] as const
    ).filter((category) => present.has(category));
  }, [rows]);

  const activeFilter: ActivityFilter =
    filter === "all" || categories.includes(filter) ? filter : "all";

  const filtered = useMemo(
    () =>
      activeFilter === "all"
        ? rows
        : rows.filter(
            (entry) => activityCategory(entry.action) === activeFilter
          ),
    [rows, activeFilter]
  );

  const visible = filtered.slice(0, visibleCount);
  const remaining = filtered.length - visible.length;

  return (
    <div className="flex flex-col gap-3">
      {filterable && categories.length > 1 && (
        <div className="flex items-center gap-2">
          <NativeSelect
            value={activeFilter}
            onChange={(event) => {
              setFilter(event.target.value as ActivityFilter);
              setVisibleCount(pageSize);
            }}
            aria-label="Filter activity"
            className="h-7 px-2 text-micro"
          >
            <option value="all">All activity ({rows.length})</option>
            {categories.map((category) => (
              <option key={category} value={category}>
                {FILTER_LABELS[category]}
              </option>
            ))}
          </NativeSelect>
        </div>
      )}
      <Chronology>
        {visible.map((entry) => (
          <ChronologyEntry key={entry.id} at={entry.createdAt} format={format}>
            {headline(entry, projectId)}
            {detail(entry, vocabularies, projectId)}
          </ChronologyEntry>
        ))}
      </Chronology>
      {remaining > 0 && (
        <div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setVisibleCount((count) => count + pageSize)}
            className="text-micro text-ink-soft hover:text-ink"
          >
            Show more ({remaining} remaining)
          </Button>
        </div>
      )}
    </div>
  );
}
