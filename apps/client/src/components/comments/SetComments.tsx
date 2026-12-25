"use client";

import { useCommentBackend } from "@/components/comments/comment-backend";
import type { ActionError, CommentWithReplies } from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";
import { SectionHead } from "@workspace/ui/components/layout/section-head";
import { useReducedMotion } from "@workspace/ui/lib/motion";
import { useEffect, useRef, useState } from "react";
import CommentCompose from "./CommentCompose";
import CommentList from "./CommentList";

type Fetched =
  | { status: "loading" }
  | { status: "ready"; comments: CommentWithReplies[] }
  | { status: "failed"; error: string };

/**
 * A set's comments where its page is not the one open: the track's studio
 * drawer. Reads the thread itself, and brings `commentId` into view once it has
 * it. Key it by the set.
 */
export function SetComments({
  sessionId,
  commentId,
}: {
  sessionId: number;
  commentId: number | null;
}) {
  const backend = useCommentBackend();
  const reducedMotion = useReducedMotion();
  const [fetched, setFetched] = useState<Fetched>({ status: "loading" });
  const [readSeq, setReadSeq] = useState(0);
  const reload = () => setReadSeq((seq) => seq + 1);

  useEffect(() => {
    let stale = false;
    void (async () => {
      const result = await backend
        .list("session", sessionId)
        .catch((): ActionError => ({ error: "Couldn't reach the server." }));
      if (stale) return;
      setFetched(
        isActionError(result)
          ? { status: "failed", error: result.error }
          : {
              status: "ready",
              comments: result.filter((comment) => comment.parentId === null),
            }
      );
    })();
    return () => {
      stale = true;
    };
  }, [backend, sessionId, readSeq]);

  // The list registers its rows again on every render; the reader is taken to
  // the comment once.
  const shownRef = useRef<number | null>(null);
  const showAsked = (id: number, node: HTMLDivElement | null) => {
    if (!node || id !== commentId || shownRef.current === id) return;
    shownRef.current = id;
    node.scrollIntoView({
      behavior: reducedMotion ? "auto" : "smooth",
      block: "center",
    });
  };

  return (
    <section className="border-t border-rule pt-5">
      <SectionHead
        count={fetched.status === "ready" ? fetched.comments.length : undefined}
      >
        COMMENTS
      </SectionHead>
      <CommentList
        comments={
          fetched.status === "failed"
            ? { error: fetched.error }
            : fetched.status === "ready"
              ? fetched.comments
              : []
        }
        loading={fetched.status === "loading"}
        onRetry={reload}
        onChange={reload}
        registerItem={showAsked}
      />
      <CommentCompose
        entityType="session"
        entityId={sessionId}
        onPosted={reload}
      />
    </section>
  );
}
