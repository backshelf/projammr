"use client";

import { useCommentBackend } from "@/components/comments/comment-backend";
import type { CommentWithUser } from "@workspace/api/api";
import { type RefObject, useEffect, useState } from "react";

/**
 * Comments that have been on this screen, by id and last change. A thread held
 * in the client still says unread after it has been read.
 */
const seen = new Set<string>();

/** How much of a comment taller than the window counts as having seen it. */
const ENOUGH_PX = 64;

/**
 * Whether to mark a comment new, and the recording that it has been seen once
 * most of `rowRef` has been on screen. It stays marked while it is up, so what
 * is new does not lose its mark the moment it is looked at.
 */
export function useCommentSeen(
  comment: Pick<CommentWithUser, "id" | "projectId" | "updatedAt" | "unread">,
  rowRef: RefObject<HTMLElement | null>
): boolean {
  const { markRead } = useCommentBackend();
  const { id, projectId } = comment;
  const key = `${id}:${comment.updatedAt}`;
  const unread =
    markRead !== undefined && comment.unread === true && !seen.has(key);
  const [marked, setMarked] = useState(unread);
  if (unread && !marked) setMarked(true);

  useEffect(() => {
    const row = rowRef.current;
    if (!unread || !row || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (
          !entry?.isIntersecting ||
          (entry.intersectionRatio < 0.6 &&
            entry.intersectionRect.height < ENOUGH_PX)
        ) {
          return;
        }
        observer.disconnect();
        seen.add(key);
        markRead(projectId, [id]);
      },
      { threshold: [0, 0.2, 0.4, 0.6] }
    );
    observer.observe(row);
    return () => observer.disconnect();
  }, [unread, key, id, projectId, markRead, rowRef]);

  return marked;
}
