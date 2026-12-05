import { getCustomFields } from "@/actions/custom-fields";
import { getLabels } from "@/actions/labels";
import { patchField } from "@/actions/patch-field";
import { getPriorityLevels } from "@/actions/priorities";
import { getStatuses } from "@/actions/statuses";
import { getTrackLabels } from "@/actions/tracks";
import {
  resolveSetField as resolveSetFieldChoices,
  settableFields,
} from "@/components/command-palette/set-field";
import type { ActionContext } from "@/components/commands/types";
import { setEntityLabels } from "@/entities/mutations";
import { applyMutation } from "@/lib/mutation";
import { Flag, Forms, Tag, TagOff } from "@backshelf/icons";
import { isActionError } from "@workspace/api/lib/action-result";
import { toast } from "sonner";
import { localRow, type PrefixCommand, type PrefixRow } from "./types";

async function resolveStatuses(
  remainder: string,
  ctx: ActionContext
): Promise<PrefixRow[]> {
  if (ctx.projectId === null) return [];
  const statuses = await getStatuses(ctx.projectId);
  if (isActionError(statuses)) return [];
  const query = remainder.trim().toLowerCase();
  return statuses
    .filter((status) => status.name.toLowerCase().includes(query))
    .slice(0, ctx.resultCap)
    .map((status) => localRow(String(status.id), status.name));
}

async function runSetStatus(row: PrefixRow, ctx: ActionContext) {
  if (row.kind !== "local" || ctx.route.kind !== "track") return;
  const result = await patchField(
    "track",
    ctx.route.trackId,
    "statusId",
    Number(row.id)
  );
  if (isActionError(result)) toast.error(result.error);
}

/**
 * The project's levels whose name holds the remainder, in the scale's order
 * with the one named exactly first, so Enter on `priority high` picks High
 * even when "Highest" sits below it.
 */
async function resolvePriorityLevels(
  remainder: string,
  ctx: ActionContext
): Promise<PrefixRow[]> {
  if (ctx.projectId === null) return [];
  const levels = await getPriorityLevels(ctx.projectId);
  if (isActionError(levels)) return [];
  const query = remainder.trim().toLowerCase();
  const exact = (name: string) => name.toLowerCase() === query;
  return levels
    .filter((level) => level.name.toLowerCase().includes(query))
    .sort((a, b) => Number(exact(b.name)) - Number(exact(a.name)))
    .slice(0, ctx.resultCap)
    .map((level) => localRow(String(level.id), level.name));
}

async function runSetPriority(row: PrefixRow, ctx: ActionContext) {
  if (row.kind !== "local" || ctx.route.kind !== "track") return;
  const result = await patchField(
    "track",
    ctx.route.trackId,
    "priorityId",
    Number(row.id)
  );
  if (isActionError(result)) toast.error(result.error);
}

/** The page's own entity, when it is one whose project can define custom fields. */
function fieldTarget(ctx: ActionContext) {
  if (ctx.route.kind === "track") {
    return { kind: "track" as const, id: ctx.route.trackId };
  }
  if (ctx.route.kind === "collection") {
    return { kind: "collection" as const, id: ctx.route.collectionId };
  }
  return null;
}

/**
 * How `set <field> <value>` can finish on this page: the page entity's title
 * or one of its project's custom fields, with the value parsed by that field's
 * kind. A row carries the write it makes as its id.
 */
async function resolveSetField(
  remainder: string,
  ctx: ActionContext
): Promise<PrefixRow[]> {
  const target = fieldTarget(ctx);
  if (ctx.projectId === null || target === null) return [];
  const fields = await getCustomFields(ctx.projectId, target.kind);
  return resolveSetFieldChoices(
    remainder,
    settableFields(isActionError(fields) ? [] : fields),
    ctx.formatters
  )
    .slice(0, ctx.resultCap)
    .map(({ key, value, title }) =>
      localRow(JSON.stringify({ key, value }), title)
    );
}

async function runSetField(row: PrefixRow, ctx: ActionContext) {
  const target = fieldTarget(ctx);
  if (row.kind !== "local" || target === null) return;
  const { key, value } = JSON.parse(row.id) as {
    key: string;
    value: string | number | boolean;
  };
  const result = await patchField(target.kind, target.id, key, value);
  if (isActionError(result)) toast.error(result.error);
}

const CREATE_LABEL_PREFIX = "create:";
const EXISTING_LABEL_PREFIX = "existing:";

async function runAddLabel(row: PrefixRow, ctx: ActionContext) {
  if (row.kind !== "local" || ctx.route.kind !== "track") return;
  const trackId = ctx.route.trackId;
  const current = await getTrackLabels(trackId);
  if (isActionError(current)) {
    toast.error(current.error);
    return;
  }

  let result;
  if (row.id.startsWith(EXISTING_LABEL_PREFIX)) {
    const labelId = Number(row.id.slice(EXISTING_LABEL_PREFIX.length));
    if (current.some((l) => l.id === labelId)) return;
    result = await applyMutation(
      setEntityLabels("track", trackId, {
        labelIds: [...current.map((l) => l.id), labelId],
      }),
      ctx.router
    );
  } else if (row.id.startsWith(CREATE_LABEL_PREFIX)) {
    const name = row.id.slice(CREATE_LABEL_PREFIX.length);
    result = await applyMutation(
      setEntityLabels("track", trackId, {
        labelIds: current.map((l) => l.id),
        names: [name],
      }),
      ctx.router
    );
  } else {
    return;
  }
  if (isActionError(result)) toast.error(result.error);
}

async function runRemoveLabel(row: PrefixRow, ctx: ActionContext) {
  if (row.kind !== "local" || ctx.route.kind !== "track") return;
  const trackId = ctx.route.trackId;
  const labelId = Number(row.id);
  const current = await getTrackLabels(trackId);
  if (isActionError(current)) {
    toast.error(current.error);
    return;
  }

  const result = await applyMutation(
    setEntityLabels("track", trackId, {
      labelIds: current.filter((l) => l.id !== labelId).map((l) => l.id),
    }),
    ctx.router
  );
  if (isActionError(result)) toast.error(result.error);
}

/** Existing project labels matching `query`, not already on the track, plus a
 *  trailing "create" row when no existing label matches the query exactly. */
async function resolveLabelCandidates(
  remainder: string,
  ctx: ActionContext
): Promise<PrefixRow[]> {
  const query = remainder.trim();
  if (query.length === 0 || ctx.route.kind !== "track") return [];
  if (ctx.projectId === null) return [];

  const [vocabulary, current] = await Promise.all([
    getLabels(ctx.projectId),
    getTrackLabels(ctx.route.trackId),
  ]);
  if (isActionError(vocabulary) || isActionError(current)) return [];

  const currentIds = new Set(current.map((l) => l.id));
  const lowerQuery = query.toLowerCase();
  const matches = vocabulary.filter(
    (label) =>
      !currentIds.has(label.id) && label.name.toLowerCase().includes(lowerQuery)
  );

  const rows = matches
    .slice(0, ctx.resultCap)
    .map((label) =>
      localRow(`${EXISTING_LABEL_PREFIX}${label.id}`, label.name)
    );

  const exactMatch = vocabulary.some(
    (label) => label.name.toLowerCase() === lowerQuery
  );
  if (!exactMatch) {
    rows.push(
      localRow(`${CREATE_LABEL_PREFIX}${query}`, `Create and add “${query}”`)
    );
  }

  return rows;
}

/** The track's current labels matching `query`, offered to remove. */
async function resolveUnlabelCandidates(
  remainder: string,
  ctx: ActionContext
): Promise<PrefixRow[]> {
  const query = remainder.trim().toLowerCase();
  if (ctx.route.kind !== "track") return [];

  const current = await getTrackLabels(ctx.route.trackId);
  if (isActionError(current)) return [];

  return current
    .filter((label) => label.name.toLowerCase().includes(query))
    .slice(0, ctx.resultCap)
    .map((label) => localRow(String(label.id), label.name));
}

export const MUTATION_PREFIX_COMMANDS: PrefixCommand[] = [
  {
    id: "status",
    prefix: "status ",
    group: "Actions",
    icon: Tag,
    mode: "async",
    hint: (remainder) => `Statuses matching “${remainder}”…`,
    description: "Change this track's status",
    emptyLabel: (remainder) => `No status matching “${remainder}”`,
    isAvailable: (ctx) =>
      ctx.canEdit && ctx.projectId !== null && ctx.route.kind === "track",
    resolve: (remainder, ctx) => resolveStatuses(remainder, ctx),
    run: (row, ctx) => runSetStatus(row, ctx),
  },
  {
    id: "priority",
    prefix: "priority ",
    group: "Actions",
    icon: Flag,
    mode: "async",
    hint: (remainder) => `Priority levels matching “${remainder}”…`,
    description: "Change this track's priority",
    emptyLabel: (remainder) => `No priority level matching “${remainder}”`,
    isAvailable: (ctx) =>
      ctx.canEdit && ctx.projectId !== null && ctx.route.kind === "track",
    resolve: (remainder, ctx) => resolvePriorityLevels(remainder, ctx),
    run: (row, ctx) => runSetPriority(row, ctx),
  },
  {
    id: "set-field",
    prefix: "set ",
    group: "Actions",
    icon: Forms,
    mode: "async",
    hint: (remainder) => `Setting “${remainder}”…`,
    description: "Set a field on this page, like “set energy 7”",
    emptyLabel: (remainder) =>
      `No field and value matching “${remainder}”; a name in quotes reaches a custom field`,
    isAvailable: (ctx) =>
      ctx.canEdit && ctx.projectId !== null && fieldTarget(ctx) !== null,
    resolve: (remainder, ctx) => resolveSetField(remainder, ctx),
    run: (row, ctx) => runSetField(row, ctx),
  },
  {
    id: "label",
    prefix: "label ",
    group: "Actions",
    icon: Tag,
    mode: "async",
    hint: (remainder) => `Labels matching “${remainder}”…`,
    description: "Add an existing label to this track, or create a new one",
    emptyLabel: () => "Type a label name",
    isAvailable: (ctx) =>
      ctx.canEdit && ctx.projectId !== null && ctx.route.kind === "track",
    resolve: (remainder, ctx) => resolveLabelCandidates(remainder, ctx),
    run: (row, ctx) => runAddLabel(row, ctx),
  },
  {
    id: "unlabel",
    prefix: "unlabel ",
    group: "Actions",
    icon: TagOff,
    mode: "async",
    hint: (remainder) => `This track's labels matching “${remainder}”…`,
    description: "Remove a label from this track",
    emptyLabel: (remainder) =>
      `This track has no label matching “${remainder}”`,
    isAvailable: (ctx) => ctx.canEdit && ctx.route.kind === "track",
    resolve: (remainder, ctx) => resolveUnlabelCandidates(remainder, ctx),
    run: (row, ctx) => runRemoveLabel(row, ctx),
  },
];
