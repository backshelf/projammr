"use client";

import type { TableActionResult } from "@/components/tables/generic-table-types";
import type { BulkSelection } from "@/entities/api";
import { browserApi } from "@/lib/browser-api";
import {
  applyMutation,
  defineMutation,
  type MutationRouter,
} from "@/lib/mutation";
import type { ApiClient } from "@workspace/api/lib/authed-client";
import {
  type ActionError,
  isActionError,
} from "@workspace/api/lib/action-result";
import { pluralizeCount } from "@workspace/session-diff/format";

export type ArchiveInput = {
  projectId: number;
  selection: BulkSelection;
  /** Names the row in the message when exactly one changed. */
  title?: string;
  /** Refreshed once the request succeeds; the same one serves the Undo. */
  router: MutationRouter;
};

export type ArchiveCommand = (
  input: ArchiveInput
) => Promise<TableActionResult>;

/** Archives or unarchives a selection, answering only the rows that changed. */
type ArchiveRequest = (
  api: ApiClient,
  projectId: number,
  selection: BulkSelection,
  archived: boolean
) => Promise<{ ids: number[]; sessionCount: number } | ActionError>;

function archivedMessage(
  noun: string,
  title: string | undefined,
  changed: number,
  sessionCount: number
): string {
  if (title === undefined || changed !== 1) {
    return `Archived ${pluralizeCount(changed, noun)}`;
  }
  if (sessionCount === 0) return `Archived ${title}`;
  return sessionCount === 1
    ? `Archived ${title} and its session`
    : `Archived ${title} and its ${sessionCount} sessions`;
}

function unarchivedMessage(
  noun: string,
  title: string | undefined,
  changed: number
): string {
  return title !== undefined && changed === 1
    ? `Unarchived ${title}`
    : `Unarchived ${pluralizeCount(changed, noun)}`;
}

/**
 * A kind's Archive and Unarchive. Each result's Undo reverses exactly the rows
 * the server said changed.
 */
export function archiveCommands(
  noun: string,
  request: ArchiveRequest
): { archive: ArchiveCommand; unarchive: ArchiveCommand } {
  async function setArchived(
    archived: boolean,
    { projectId, selection, title, router }: ArchiveInput
  ): Promise<TableActionResult> {
    const result = await applyMutation(
      defineMutation(
        () => request(browserApi, projectId, selection, archived),
        ["route"]
      ),
      router
    );
    if (isActionError(result)) return { ok: false, message: result.error };

    const { ids, sessionCount } = result;
    if (ids.length === 0) {
      return {
        ok: true,
        message: `No ${noun}s to ${archived ? "archive" : "unarchive"}`,
      };
    }

    return {
      ok: true,
      message: archived
        ? archivedMessage(noun, title, ids.length, sessionCount)
        : unarchivedMessage(noun, title, ids.length),
      undo: () =>
        setArchived(!archived, {
          projectId,
          selection: { ids },
          title,
          router,
        }),
    };
  }

  return {
    archive: (input) => setArchived(true, input),
    unarchive: (input) => setArchived(false, input),
  };
}
