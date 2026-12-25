"use server";

import { serverApi } from "@/lib/server-api";
import { written } from "@/lib/write-action";
import {
  toActionOutcome,
  toActionResult,
} from "@workspace/api/lib/action-result";
import {
  ActionError,
  NoteDetail,
  NoteSummary,
  TrashedNote,
} from "@workspace/api/api";

export const getMyNotes = async (): Promise<NoteSummary[] | ActionError> => {
  const res = await serverApi.GET("/api/notes");

  return toActionResult(res, "Failed to fetch notes");
};

export const getNote = async (
  id: number
): Promise<NoteDetail | ActionError> => {
  const res = await serverApi.GET("/api/notes/{id}", {
    params: { path: { id: String(id) } },
  });

  return toActionResult(res, "Failed to fetch note");
};

export const deleteNote = async (
  id: number
): Promise<{ success: true } | ActionError> => {
  const res = await serverApi.DELETE("/api/notes/{id}", {
    params: { path: { id: String(id) } },
  });

  return toActionOutcome(res, "Failed to delete note", {
    success: true,
  } as const);
};

/** The caller's own deleted notes that can still be restored. */
export const getTrashedNotes = async (): Promise<
  TrashedNote[] | ActionError
> => {
  const res = await serverApi.GET("/api/notes/trash");

  return toActionResult(res, "Failed to fetch deleted notes");
};

/** Puts a deleted note back; `linkLost` when the track it was lyrics for no longer takes it. */
export const restoreNote = async (
  id: number
): Promise<{ note: NoteDetail; linkLost: boolean } | ActionError> => {
  const res = await serverApi.POST("/api/notes/{id}/restore", {
    params: { path: { id: String(id) } },
  });

  return written(toActionResult(res, "Failed to restore note"));
};

/** Deletes a note in the trash for good. */
export const purgeNote = async (
  id: number
): Promise<{ success: true } | ActionError> => {
  const res = await serverApi.DELETE("/api/notes/trash/{id}", {
    params: { path: { id: String(id) } },
  });

  return written(
    toActionOutcome(res, "Failed to delete note", { success: true } as const)
  );
};

export const linkNote = async (
  id: number,
  trackId: number
): Promise<NoteDetail | ActionError> => {
  const res = await serverApi.POST("/api/notes/{id}/link", {
    params: { path: { id: String(id) } },
    body: { trackId },
  });

  return written(toActionResult(res, "Failed to link note"));
};

export const unlinkNote = async (
  id: number
): Promise<NoteDetail | ActionError> => {
  const res = await serverApi.POST("/api/notes/{id}/unlink", {
    params: { path: { id: String(id) } },
  });

  return written(toActionResult(res, "Failed to unlink note"));
};
