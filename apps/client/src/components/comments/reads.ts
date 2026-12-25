"use client";

import type { Mentionable } from "@/components/comments/comment-backend";
import { browserApi } from "@/lib/browser-api";
import { notifyInvalidated } from "@/lib/mutation";

/** Ids seen since the last write, by project: a thread scrolling in is one request. */
const seen = new Map<number, Set<number>>();

/**
 * Records that the viewer has had these comments on screen, and has the unread
 * counts read again. It goes straight to the API rather than through a server
 * action, which would re-render the page being read.
 */
export function markCommentsRead(projectId: number, commentIds: number[]) {
  const waiting = seen.get(projectId);
  if (waiting) {
    for (const id of commentIds) waiting.add(id);
    return;
  }
  const batch = new Set(commentIds);
  seen.set(projectId, batch);
  queueMicrotask(() => {
    seen.delete(projectId);
    void postRead(projectId, { ids: [...batch] });
  });
}

/** Marks comments read; false when the server could not be told. */
export async function postRead(
  projectId: number,
  which: { ids: number[] } | { through: number }
): Promise<boolean> {
  const response = await browserApi
    .POST("/api/projects/{id}/feedback/read", {
      params: { path: { id: String(projectId) } },
      body: which,
    })
    .catch(() => null);
  if (!response?.response.ok) return false;
  notifyInvalidated("feedback");
  return true;
}

/** The project's members by name, read when somebody first types an `@`. */
export async function mentionable(projectId: number): Promise<Mentionable[]> {
  const { data } = await browserApi.GET("/api/projects/{id}/members", {
    params: { path: { id: String(projectId) } },
  });
  return (data ?? []).flatMap(({ user }) =>
    user ? [{ id: user.id, name: user.name }] : []
  );
}
