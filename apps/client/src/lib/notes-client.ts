"use client";

import { browserApi } from "@/lib/browser-api";
import type { NewNote, NotePatch } from "@workspace/api/api";

/*
 * The autosave path for the notebook editor. These bypass Server Actions
 * because the editor's save queue fires on every debounced keystroke burst —
 * a hot loop `toActionResult` is not built for, since a stale-version PATCH
 * (or a link onto a track that already has a note) answers 409 and the
 * editor needs that status to offer a choice of versions, which `toActionResult`
 * would collapse into an indistinguishable `{ error }`. So these return
 * openapi-fetch's raw `{ data, error, response }` and the caller reads
 * `response.status` itself.
 */

export const createNoteClient = (input: NewNote) =>
  browserApi.POST("/api/notes", { body: input });

/** The line answering `q` in each of the caller's notes that has one, by note id. */
export async function searchNoteLines(
  q: string,
  signal: AbortSignal
): Promise<ReadonlyMap<number, string> | null> {
  const { data } = await browserApi.GET("/api/notes/search", {
    params: { query: { q } },
    signal,
  });
  return data ? new Map(data.map(({ id, line }) => [id, line])) : null;
}

export const saveNoteClient = (
  id: number,
  version: number,
  patch: Omit<NotePatch, "version">
) =>
  browserApi.PATCH("/api/notes/{id}", {
    params: { path: { id: String(id) } },
    body: { version, ...patch },
  });

export const getNoteClient = (id: number) =>
  browserApi.GET("/api/notes/{id}", {
    params: { path: { id: String(id) } },
  });

export const listNoteVersionsClient = (id: number) =>
  browserApi.GET("/api/notes/{id}/versions", {
    params: { path: { id: String(id) } },
  });

export const getNoteVersionClient = (id: number, versionId: number) =>
  browserApi.GET("/api/notes/{id}/versions/{versionId}", {
    params: { path: { id: String(id), versionId: String(versionId) } },
  });

export const restoreNoteVersionClient = (
  id: number,
  versionId: number,
  version: number
) =>
  browserApi.POST("/api/notes/{id}/versions/{versionId}/restore", {
    params: { path: { id: String(id), versionId: String(versionId) } },
    body: { version },
  });
