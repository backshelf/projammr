"use client";

import CommentList from "@/components/comments/CommentList";
import {
  COMMENT_PARAM,
  commentHref,
  SONG_COMMENT_PARAM,
} from "@/lib/comment-href";
import { SET_COMMENT_PARAM } from "@/lib/set-comment";
import type { ActionError, CommentWithReplies } from "@workspace/api/api";
import type { EntityKind } from "@workspace/api/lib/enums";
import { useSearchParams } from "next/navigation";

/** The param naming a comment on each kind's own page. */
const PARAM: Record<EntityKind, string> = {
  project: COMMENT_PARAM,
  collection: COMMENT_PARAM,
  track: SONG_COMMENT_PARAM,
  session: SET_COMMENT_PARAM,
};

/** The comment on an entity's own thread the address asks for, or null. */
export function useLinkedComment(kind: EntityKind): number | null {
  const id = Number(useSearchParams()?.get(PARAM[kind]));
  return Number.isInteger(id) && id > 0 ? id : null;
}

/** An entity's own thread on its page, which a link can lead to a comment in. */
export function TargetCommentList({
  kind,
  entityId,
  comments,
}: {
  kind: EntityKind;
  entityId: number;
  comments: CommentWithReplies[] | ActionError;
}) {
  return (
    <CommentList
      comments={comments}
      linkedId={useLinkedComment(kind)}
      hrefOf={(comment) =>
        commentHref(comment.projectId, { type: kind, id: entityId }, comment.id)
      }
    />
  );
}
