"use client";

import type { TableActionResult } from "@/components/tables/generic-table-types";
import { browserApi } from "@/lib/browser-api";
import { defineMutation, type Mutation } from "@/lib/mutation";
import type {
  ActionError,
  TableEntityKind,
  TrashItem,
} from "@workspace/api/api";
import {
  isActionError,
  toActionResult,
} from "@workspace/api/lib/action-result";
import { pluralizeCount } from "@workspace/session-diff/format";

type TrashKind = TrashItem["kind"];
export type TrashRef = Pick<TrashItem, "kind" | "id">;

/** What a restore could not put back, because it is gone or in use elsewhere. */
type RestoreLoss = { collections: number; sessions: number; lyrics: number };
type Restored = { restored: TrashRef[]; lost: RestoreLoss };

/** The most items one restore or purge request takes. */
const REQUEST_LIMIT = 1000;

/** Whether a deleted row of this kind waits in the trash; a session does not. */
export const isTrashKind = (kind: TableEntityKind): kind is TrashKind =>
  kind !== "session";

function batches<T>(items: readonly T[]): T[][] {
  const out: T[][] = [];
  for (let at = 0; at < items.length; at += REQUEST_LIMIT) {
    out.push(items.slice(at, at + REQUEST_LIMIT));
  }
  return out;
}

/** Takes items back out of the project's trash. */
export const restoreTrash = (projectId: number, items: readonly TrashRef[]) =>
  defineMutation(async (): Promise<Restored | ActionError> => {
    const all: Restored = {
      restored: [],
      lost: { collections: 0, sessions: 0, lyrics: 0 },
    };
    for (const batch of batches(items)) {
      const result = await toActionResult<Restored>(
        await browserApi.POST("/api/projects/{id}/trash/restore", {
          params: { path: { id: String(projectId) } },
          body: { items: batch },
        }),
        "Could not restore"
      );
      if (isActionError(result)) {
        if (all.restored.length === 0) return result;
        break;
      }
      all.restored.push(...result.restored);
      all.lost.collections += result.lost.collections;
      all.lost.sessions += result.lost.sessions;
      all.lost.lyrics += result.lost.lyrics;
    }
    return all;
  }, ["route", "collection-tracks", "track-sessions"]);

/** Deletes items in the project's trash for good. */
export const purgeTrash = (projectId: number, items: readonly TrashRef[]) =>
  defineMutation(async (): Promise<{ purged: number } | ActionError> => {
    let purged = 0;
    for (const batch of batches(items)) {
      const result = await toActionResult<{ purged: TrashRef[] }>(
        await browserApi.DELETE("/api/projects/{id}/trash", {
          params: { path: { id: String(projectId) } },
          body: { items: batch },
        }),
        "Could not delete for good"
      );
      if (isActionError(result)) {
        if (purged === 0) return result;
        break;
      }
      purged += result.purged.length;
    }
    return { purged };
  }, ["route"]);

function lossSentence({ collections, sessions, lyrics }: RestoreLoss) {
  const parts = [
    collections > 0 && pluralizeCount(collections, "collection place"),
    sessions > 0 && pluralizeCount(sessions, "session link"),
    lyrics > 0 && (lyrics === 1 ? "the lyrics" : `${lyrics} sets of lyrics`),
  ].filter((part) => part !== false);
  return parts.length === 0
    ? ""
    : `. Could not put back ${parts.join(", ")}: gone or changed since`;
}

/** What a restore did, in one line, and whether any of what was asked came back. */
export function restoreOutcome(
  items: readonly TrashRef[],
  title: string | undefined,
  result: Restored | ActionError
): TableActionResult {
  if (isActionError(result)) return { ok: false, message: result.error };
  const { restored, lost } = result;
  const kinds = new Set(items.map(({ kind }) => kind));
  const noun = kinds.size === 1 ? [...kinds][0]! : "item";
  if (restored.length === 0) {
    return {
      ok: false,
      message: `${title ?? `Those ${noun}s`} can no longer be restored`,
    };
  }
  const missing = items.length - restored.length;
  const what =
    title !== undefined && restored.length === 1
      ? title
      : pluralizeCount(restored.length, noun);
  return {
    ok: true,
    message: `Restored ${what}${missing > 0 ? `, ${missing} could not be` : ""}${lossSentence(lost)}`,
  };
}

/**
 * The Undo of a delete: puts exactly `ids` back. None for a kind that is
 * deleted for good, or for a delete that took nothing.
 */
export function undoDelete(
  mutate: <T>(mutation: Mutation<T>) => Promise<T>,
  {
    kind,
    projectId,
    ids,
    title,
  }: {
    kind: TableEntityKind;
    projectId: number;
    ids: readonly number[];
    /** Names the row in the message when exactly one comes back. */
    title?: string;
  }
): (() => Promise<TableActionResult>) | undefined {
  if (!isTrashKind(kind) || ids.length === 0) return undefined;
  const items = ids.map((id) => ({ kind, id }));
  return async () =>
    restoreOutcome(items, title, await mutate(restoreTrash(projectId, items)));
}
