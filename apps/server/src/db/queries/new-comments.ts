import { and, desc, eq, gte, isNull, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { excerpt } from "../../lib/excerpt.js";
import { db } from "../index.js";
import { publicUserSchema, users } from "../schema/auth.js";
import { collections } from "../schema/collections.js";
import { comments, commentSchema } from "../schema/comments.js";
import { projects } from "../schema/projects.js";
import { sessions } from "../schema/sessions.js";
import { trackAudios, tracks } from "../schema/tracks.js";
import { activityTargetSchema } from "./activity.js";

/** A comment as the project home announces it: what it says, and where it is. */
export const newCommentSchema = commentSchema
  .pick({ id: true, positionMs: true, createdAt: true, fromGuest: true })
  .extend({
    excerpt: z.string(),
    user: publicUserSchema.pick({ name: true }).nullable(),
    /** The track's version it was left on, null for one on anything else. */
    version: z.number().nullable(),
    entityType: activityTargetSchema,
    entityId: z.number(),
    entityName: z.string(),
  });
export type NewComment = z.infer<typeof newCommentSchema>;

/**
 * The open comments other people left in a project at or after `since`, newest
 * first, at most `limit` of them. `total` counts them all. A comment on an
 * audio version is reported against its track, which is where it opens.
 */
export async function getNewComments(
  projectId: number,
  viewerId: string,
  since: Date,
  limit: number
): Promise<{ comments: NewComment[]; total: number }> {
  const targets = (type: (typeof comments.$inferSelect)["targetType"]) =>
    eq(comments.targetType, type);
  const rows = await db
    .select({
      id: comments.id,
      content: comments.content,
      positionMs: comments.positionMs,
      createdAt: comments.createdAt,
      targetType: comments.targetType,
      targetId: comments.targetId,
      fromGuest: comments.fromGuest,
      user: { name: users.name },
      trackId: tracks.id,
      version: trackAudios.version,
      entityName: sql<
        string | null
      >`coalesce(${tracks.title}, ${collections.title}, ${sessions.name}, ${projects.name})`,
      total: sql<number>`count(*) over ()`.mapWith(Number),
    })
    .from(comments)
    .leftJoin(users, eq(users.id, comments.userId))
    .leftJoin(
      trackAudios,
      and(targets("track_audio"), eq(trackAudios.id, comments.targetId))
    )
    .leftJoin(
      tracks,
      or(
        eq(tracks.id, trackAudios.trackId),
        and(targets("track"), eq(tracks.id, comments.targetId))
      )
    )
    .leftJoin(
      collections,
      and(targets("collection"), eq(collections.id, comments.targetId))
    )
    .leftJoin(
      sessions,
      and(targets("session"), eq(sessions.id, comments.targetId))
    )
    .leftJoin(
      projects,
      and(targets("project"), eq(projects.id, comments.targetId))
    )
    .where(
      and(
        eq(comments.projectId, projectId),
        gte(comments.createdAt, since),
        isNull(comments.resolvedAt),
        or(isNull(comments.userId), ne(comments.userId, viewerId))
      )
    )
    .orderBy(desc(comments.createdAt), desc(comments.id))
    .limit(limit);

  return {
    comments: rows.flatMap((row): NewComment[] => {
      if (row.entityName === null) return [];
      const target =
        row.targetType === "track_audio"
          ? row.trackId !== null && {
              entityType: "track" as const,
              entityId: row.trackId,
            }
          : { entityType: row.targetType, entityId: row.targetId };
      if (!target) return [];
      return [
        {
          id: row.id,
          positionMs: row.positionMs,
          createdAt: row.createdAt,
          excerpt: excerpt(row.content),
          fromGuest: row.fromGuest,
          user: row.user,
          version: row.version,
          entityName: row.entityName,
          ...target,
        },
      ];
    }),
    total: rows[0]?.total ?? 0,
  };
}
