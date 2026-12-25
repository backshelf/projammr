import { and, asc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { mentionedIn } from "../../lib/mentions.js";
import { db, type Tx } from "../index.js";
import { publicUserMask, publicUserSchema, users } from "../schema/auth.js";
import {
  commentMentions,
  commentReads,
  comments,
  commentSchema,
  type NewComment,
} from "../schema/comments.js";
import { rawCommentTargetEnum } from "../schema/enums.js";
import { members } from "../schema/projects.js";
import { trackAudios } from "../schema/tracks.js";
import { COMMENT_TARGETS } from "../../entities/index.js";
import { type MemberRole, roleSatisfies } from "./authorization.js";
import { unreadBy } from "./feedback.js";

export const commentWithUserSchema = commentSchema.extend({
  user: publicUserSchema.nullable(),
  resolver: publicUserSchema.nullable(),
  /** What the share link a guest came through is called; members alone read it. */
  via: z.string().nullable(),
  /** The members it names with `@`; a share guest is not told. */
  mentions: z.array(z.object({ id: z.string(), name: z.string() })),
  /** Whether the reader has yet to have it on screen. Their own never is. */
  unread: z.boolean(),
  viewerCan: z.object({ amend: z.boolean(), resolve: z.boolean() }),
});

export const commentWithRepliesSchema = commentWithUserSchema.extend({
  replies: z.array(commentWithUserSchema),
});

type CommentTarget = (typeof rawCommentTargetEnum)[number];

/**
 * Who is asking: their user id (null for an anonymous share reader) and their
 * role in the comment's project (null when they hold none, as a share guest).
 */
export type CommentActor = { userId: string | null; role: MemberRole | null };

/** An actor that writes: a write always has a signed-in user behind it. */
export type CommentWriter = CommentActor & { userId: string };

/** Everything a read of a comment brings with it, for this reader. */
const commentParts = (actor: CommentActor) =>
  ({
    columns: { sharelinkId: false },
    with: {
      user: { columns: publicUserMask },
      resolver: { columns: publicUserMask },
      sharelink: { columns: { description: true } },
      mentions: { columns: { id: true, name: true } },
    },
    extras: {
      unread: (c: typeof comments) =>
        actor.role != null && actor.userId != null
          ? unreadBy(c, actor.userId)
          : sql<boolean>`false`,
    },
  }) as const;

/**
 * A comment as this reader is given it. What a share link is called and who a
 * comment names are the team's own business, so a reader with no role in the
 * project gets neither.
 *
 * What the actor may do with a comment: the author amends it; a member who is
 * the author or an editor resolves a top-level comment (a share guest, who has
 * no role, never does), and a reply is never resolved on its own.
 */
function forReader<
  T extends {
    userId: string | null;
    parentId: number | null;
    sharelink: { description: string | null } | null;
    mentions: { id: string; name: string }[];
  },
>({ sharelink, mentions, ...comment }: T, actor: CommentActor) {
  const amend = actor.userId != null && comment.userId === actor.userId;
  const resolve =
    actor.role != null &&
    comment.parentId == null &&
    (amend || roleSatisfies(actor.role, "editor"));
  const member = actor.role != null;
  return {
    ...comment,
    via: member ? sharelink?.description?.trim() || null : null,
    mentions: member ? mentions : [],
    viewerCan: { amend, resolve },
  };
}

/**
 * Records who a member's comment names, from its text. Someone an edit names
 * for the first time has it unread again, since what they read did not.
 */
async function writeMentions(
  tx: Tx,
  comment: { id: number; projectId: number; content: string }
) {
  const people = await tx
    .select({ id: users.id, name: users.name })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .where(eq(members.projectId, comment.projectId));
  const named = mentionedIn(comment.content, people).map((user) => user.id);

  const before = await tx
    .delete(commentMentions)
    .where(eq(commentMentions.commentId, comment.id))
    .returning({ userId: commentMentions.userId });
  if (named.length === 0) return;

  await tx
    .insert(commentMentions)
    .values(named.map((userId) => ({ commentId: comment.id, userId })));

  const added = named.filter(
    (userId) => !before.some((row) => row.userId === userId)
  );
  if (added.length > 0) {
    await tx
      .delete(commentReads)
      .where(
        and(
          eq(commentReads.commentId, comment.id),
          inArray(commentReads.userId, added)
        )
      );
  }
}

/**
 * Resolver for `authorizeProject`: a comment's project is the project of the
 * entity it targets, which that entity answers for itself.
 */
export async function projectIdForCommentTarget(
  targetType: CommentTarget,
  targetId: number
) {
  if (Number.isNaN(targetId)) return null;
  return COMMENT_TARGETS[targetType].projectIdFor(targetId);
}

export async function projectIdForComment(commentId: number) {
  if (Number.isNaN(commentId)) return null;
  const [row] = await db
    .select({ projectId: comments.projectId })
    .from(comments)
    .where(eq(comments.id, commentId));
  return row?.projectId ?? null;
}

/**
 * A reply hangs under a top-level comment on the same entity. Anything else —
 * a parent on a different target, in a different project, outside the caller's
 * private share thread, or gone — is refused the same way a missing parent is
 * so the error says nothing about inaccessible comments. Replying to a reply
 * is refused with 400 since threads are one level deep.
 */
async function assertReplyParent(
  parentId: number,
  targetType: CommentTarget,
  targetId: number,
  privateRootUserId?: string
) {
  const [parent] = await db
    .select({
      targetType: comments.targetType,
      targetId: comments.targetId,
      parentId: comments.parentId,
      userId: comments.userId,
    })
    .from(comments)
    .where(eq(comments.id, parentId));

  if (
    !parent ||
    parent.targetType !== targetType ||
    parent.targetId !== targetId
  ) {
    throw new HTTPException(404, {
      message: "Parent comment not found on this target",
    });
  }

  if (privateRootUserId !== undefined) {
    let rootUserId = parent.userId;
    if (parent.parentId != null) {
      const [root] = await db
        .select({ userId: comments.userId })
        .from(comments)
        .where(eq(comments.id, parent.parentId));
      rootUserId = root?.userId ?? null;
    }
    if (rootUserId !== privateRootUserId) {
      throw new HTTPException(404, {
        message: "Parent comment not found on this target",
      });
    }
  }

  if (parent.parentId != null) {
    throw new HTTPException(400, {
      message: "Replies cannot be nested more than one level deep",
    });
  }
}

export async function createComment(
  comment: Omit<NewComment, "projectId">,
  actor: CommentWriter,
  projectId: number,
  options?: { privateRootUserId?: string }
) {
  if (comment.parentId != null) {
    await assertReplyParent(
      comment.parentId,
      comment.targetType,
      comment.targetId,
      options?.privateRootUserId
    );
  }

  const id = await db.transaction(async (tx) => {
    // The caller found the target when it resolved its project; the lock is
    // what keeps it there until the comment commits.
    const target = COMMENT_TARGETS[comment.targetType];
    if (
      target.lockForComment &&
      !(await target.lockForComment(tx, comment.targetId))
    ) {
      throw new HTTPException(404, { message: "Comment target not found" });
    }

    const [result] = await tx
      .insert(comments)
      .values({ ...comment, userId: actor.userId, projectId })
      .returning();

    if (!result) throw new Error("Failed to create comment");
    if (!result.fromGuest) await writeMentions(tx, result);
    return result.id;
  });

  return getComment(id, actor);
}

/**
 * Comments on a track audio either mark a point on the waveform (`positionMs`)
 * or address the version as a whole (no position). The un-positioned ones read
 * as the general discussion and belong above the markers, so the ordering is
 * spelled out with `nulls first` rather than left to Postgres' `nulls last`
 * default for ascending sorts.
 */
const commentOrder = (c: typeof comments) => [
  sql`${c.positionMs} asc nulls first`,
  asc(c.createdAt),
];

export function getCommentsForTarget(
  targetType: CommentTarget,
  targetId: number,
  actor: CommentActor
) {
  return getThreads([{ targetType, targetId: { in: [targetId] } }], actor);
}

/** Every thread about a track: on the song, and on each version of it. */
export async function getCommentsForTrack(
  trackId: number,
  actor: CommentActor
) {
  const versions = await db
    .select({ id: trackAudios.id })
    .from(trackAudios)
    .where(eq(trackAudios.trackId, trackId));
  return getThreads(
    [
      { targetType: "track", targetId: { in: [trackId] } },
      {
        targetType: "track_audio",
        targetId: { in: versions.map((version) => version.id) },
      },
    ],
    actor
  );
}

async function getThreads(
  on: { targetType: CommentTarget; targetId: { in: number[] } }[],
  actor: CommentActor
) {
  const parts = commentParts(actor);
  const results = await db.query.comments.findMany({
    ...parts,
    where: { OR: on, parentId: { isNull: true } },
    with: {
      ...parts.with,
      replies: { ...parts, orderBy: commentOrder },
    },
    orderBy: commentOrder,
  });

  return results.map(({ replies, ...root }) => ({
    ...forReader(root, actor),
    replies: replies.map((reply) => forReader(reply, actor)),
  }));
}

async function getComment(commentId: number, actor: CommentActor) {
  const result = await db.query.comments.findFirst({
    ...commentParts(actor),
    where: { id: commentId },
  });

  if (!result) throw new HTTPException(404);

  return forReader(result, actor);
}

/** Which entity a comment sits on, for a caller that needs no more than that. */
export async function getCommentTarget(commentId: number) {
  const [row] = await db
    .select({ targetType: comments.targetType, targetId: comments.targetId })
    .from(comments)
    .where(eq(comments.id, commentId));

  if (!row) throw new HTTPException(404);

  return row;
}

/**
 * Tells a comment that is not there apart from one that belongs to someone
 * else. Only runs when a write matched no rows, so the ordinary path stays a
 * single statement.
 */
async function rejectUnownedComment(
  commentId: number,
  action: "edit" | "delete"
) {
  const [row] = await db
    .select({ id: comments.id })
    .from(comments)
    .where(eq(comments.id, commentId));

  return row
    ? new HTTPException(403, {
        message: `You can only ${action} your own comments`,
      })
    : new HTTPException(404);
}

export async function updateComment(
  commentId: number,
  data: Partial<NewComment>,
  actor: CommentWriter
) {
  // Ownership rides in the `where`, so a non-owner's update simply matches
  // nothing rather than being caught after a separate read.
  const result = await db.transaction(async (tx) => {
    const [row] = await tx
      .update(comments)
      .set(data)
      .where(and(eq(comments.id, commentId), eq(comments.userId, actor.userId)))
      .returning();
    if (row && !row.fromGuest) await writeMentions(tx, row);
    return row;
  });

  if (!result) throw await rejectUnownedComment(commentId, "edit");

  return getComment(result.id, actor);
}

/**
 * Moves a top-level comment between open and resolved. The state check rides in
 * the `where`, so of two concurrent calls only one matches a row and reports
 * `changed`; a comment already in the wanted state keeps its resolver and time.
 */
async function setResolution(
  commentId: number,
  actor: CommentWriter,
  resolved: boolean
) {
  const existing = await getComment(commentId, actor);
  if (existing.parentId != null) {
    throw new HTTPException(400, {
      message: "Only a top-level comment can be resolved",
    });
  }
  if (!existing.viewerCan.resolve) {
    throw new HTTPException(403, {
      message: "Only the author or a project editor can resolve a comment",
    });
  }

  const [moved] = await db
    .update(comments)
    .set(
      resolved
        ? { resolvedAt: new Date(), resolvedBy: actor.userId }
        : { resolvedAt: null, resolvedBy: null }
    )
    .where(
      and(
        eq(comments.id, commentId),
        resolved ? isNull(comments.resolvedAt) : isNotNull(comments.resolvedAt)
      )
    )
    .returning({ id: comments.id });

  return { comment: await getComment(commentId, actor), changed: !!moved };
}

/** Resolves an open comment as the actor; a resolved one is left as it is. */
export function resolveComment(commentId: number, actor: CommentWriter) {
  return setResolution(commentId, actor, true);
}

/** Reopens a resolved comment; an open one is left as it is. */
export function reopenComment(commentId: number, actor: CommentWriter) {
  return setResolution(commentId, actor, false);
}

export async function deleteComment(commentId: number, userId: string) {
  const [result] = await db
    .delete(comments)
    .where(and(eq(comments.id, commentId), eq(comments.userId, userId)))
    .returning({ id: comments.id });

  if (!result) throw await rejectUnownedComment(commentId, "delete");

  return { deleted: true };
}
