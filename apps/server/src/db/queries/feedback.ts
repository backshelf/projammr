import {
  and,
  asc,
  count,
  desc,
  eq,
  getColumnTable,
  getTableName,
  inArray,
  isNotNull,
  isNull,
  lte,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { alias, type PgColumn } from "drizzle-orm/pg-core";
import { z } from "zod";
import { db } from "../index.js";
import { publicUserColumns, publicUserSchema, users } from "../schema/auth.js";
import { collections } from "../schema/collections.js";
import {
  commentMentions,
  commentReads,
  comments,
  commentSchema,
} from "../schema/comments.js";
import { type rawEntityKindEnum } from "../schema/enums.js";
import { members, projects } from "../schema/projects.js";
import { sessions } from "../schema/sessions.js";
import { sharelinks } from "../schema/sharelinks.js";
import { trackAudios, tracks } from "../schema/tracks.js";
import { activityTargetSchema } from "./activity.js";
import { sessionArchived } from "./session-archive.js";

/** The columns the unread rule reads, of `comments` or an alias of it. */
type CommentColumns = {
  id: PgColumn;
  userId: PgColumn;
  projectId: PgColumn;
  createdAt: PgColumn;
};

/**
 * A column written with its table, for a correlated subquery. A select from one
 * table writes its columns bare, and inside a subquery a bare `project_id` or
 * `id` is the inner table's.
 */
const outer = (column: PgColumn): SQL =>
  sql`${sql.identifier(getTableName(getColumnTable(column)))}.${sql.identifier(column.name)}`;

/**
 * Whether a comment is unread to `userId`: someone else wrote it since they
 * joined the project (or since unread began to be kept), and they have not had
 * it on screen. Never true for someone who is not a member.
 */
export const unreadBy = (c: CommentColumns, userId: string): SQL<boolean> =>
  sql<boolean>`(${outer(c.userId)} is distinct from ${userId}
    and ${outer(c.createdAt)} > (select m.feedback_since from ${members} m where m.user_id = ${userId} and m.project_id = ${outer(c.projectId)})
    and not exists (select 1 from ${commentReads} r where r.user_id = ${userId} and r.comment_id = ${outer(c.id)})) is true`;

const mentions = (commentId: PgColumn, userId: string): SQL<boolean> =>
  sql<boolean>`exists (select 1 from ${commentMentions} n where n.comment_id = ${outer(commentId)} and n.user_id = ${userId})`;

/** How many threads each version has open: comments nobody has resolved, replies aside. */
export async function openCommentsByVersion(
  trackAudioIds: number[]
): Promise<Map<number, number>> {
  if (trackAudioIds.length === 0) return new Map();
  const rows = await db
    .select({ id: comments.targetId, open: count() })
    .from(comments)
    .where(
      and(
        eq(comments.targetType, "track_audio"),
        inArray(comments.targetId, trackAudioIds),
        isNull(comments.parentId),
        isNull(comments.resolvedAt)
      )
    )
    .groupBy(comments.targetId);
  return new Map(rows.map((row) => [row.id, row.open]));
}

/** How many threads a track has open, on the song and on every version of it. */
export const openCommentsOnTrack = sql<number>`(select count(*) from ${comments} c
  where c.parent_id is null and c.resolved_at is null
    and ((c.target_type = 'track' and c.target_id = ${outer(tracks.id)})
      or (c.target_type = 'track_audio' and c.target_id in (select a.id from ${trackAudios} a where a.track_id = ${outer(tracks.id)}))))`;

/** The version a comment on an audio is about, joined on `comments`. */
const onVersion = and(
  eq(comments.targetType, "track_audio"),
  eq(trackAudios.id, comments.targetId)
);
/** The track a comment is about, straight or through a version of it. */
const onTrack = or(
  and(eq(comments.targetType, "track"), eq(tracks.id, comments.targetId)),
  eq(tracks.id, trackAudios.trackId)
);
const onCollection = and(
  eq(comments.targetType, "collection"),
  eq(collections.id, comments.targetId)
);
const onSession = and(
  eq(comments.targetType, "session"),
  eq(sessions.id, comments.targetId)
);

/**
 * Leaves out a comment on something archived, or on something that is gone.
 * Read with the four joins above.
 */
const onSomethingLive = or(
  eq(comments.targetType, "project"),
  and(isNotNull(collections.id), isNull(collections.archivedAt)),
  and(isNotNull(tracks.id), isNull(tracks.archivedAt)),
  and(isNotNull(sessions.id), sql`not ${sessionArchived}`)
);

/** What a comment is about, as the client names and links it. */
const aboutType = sql<
  (typeof rawEntityKindEnum)[number]
>`case ${comments.targetType} when 'track_audio' then 'track' else ${comments.targetType}::text end`;
const aboutId = sql<number>`coalesce(${trackAudios.trackId}, ${comments.targetId})`;
const aboutName = sql<string>`coalesce(${tracks.title}, ${collections.title}, ${sessions.name}, ${projects.name})`;

const feedbackThreadSchema = commentSchema
  .pick({
    id: true,
    targetType: true,
    targetId: true,
    content: true,
    createdAt: true,
    positionMs: true,
    resolvedAt: true,
    fromGuest: true,
  })
  .extend({
    user: publicUserSchema.nullable(),
    /** What the team calls the share link a guest came through, when it has a name. */
    via: z.string().nullable(),
    about: z.object({
      type: activityTargetSchema,
      id: z.number(),
      name: z.string(),
    }),
    /** The version the thread is on; null for one on the song or anything else. */
    version: z.number().nullable(),
    replyCount: z.number(),
    lastCommentAt: z.date(),
    /** How many of the thread's comments the caller has not read. */
    unreadCount: z.number(),
    /** The oldest of those, which a link to the thread lands on. */
    firstUnreadId: z.number().nullable(),
    /** Whether an unread one names the caller. */
    mentionsViewer: z.boolean(),
  });

export type FeedbackThread = z.infer<typeof feedbackThreadSchema>;

export const feedbackPageSchema = z.object({
  threads: z.array(feedbackThreadSchema),
  total: z.number(),
});

const FEEDBACK_PAGE_SIZE = 50;

export const feedbackQuerySchema = z.object({
  show: z
    .enum(["open", "unread"])
    .default("open")
    .describe(
      "`open`: threads nobody has resolved. `unread`: threads with a comment the caller has not read, resolved or not."
    ),
  limit: z.coerce.number().int().min(1).max(200).default(FEEDBACK_PAGE_SIZE),
  offset: z.coerce.number().int().min(0).default(0),
});

/**
 * A project's comment threads that are waiting on someone, leaving out
 * anything archived. Threads about the same thing come together, the thing
 * talked about last first, and within it by version, then by time.
 */
export async function getFeedback(
  projectId: number,
  userId: string,
  { show, limit, offset }: z.infer<typeof feedbackQuerySchema>
): Promise<z.infer<typeof feedbackPageSchema>> {
  const inThread = alias(comments, "in_thread");
  const where = and(
    eq(comments.projectId, projectId),
    isNull(comments.parentId),
    onSomethingLive,
    show === "open"
      ? isNull(comments.resolvedAt)
      : sql`exists (select 1 from ${comments} ${sql.identifier("in_thread")}
          where (${inThread.id} = ${comments.id} or ${inThread.parentId} = ${comments.id})
            and ${unreadBy(inThread, userId)})`
  );

  const rows = await db
    .select({
      id: comments.id,
      targetType: comments.targetType,
      targetId: comments.targetId,
      content: comments.content,
      createdAt: comments.createdAt,
      positionMs: comments.positionMs,
      resolvedAt: comments.resolvedAt,
      fromGuest: comments.fromGuest,
      user: publicUserColumns,
      via: sharelinks.label,
      aboutType,
      aboutId: aboutId.mapWith(Number),
      aboutName,
      version: trackAudios.version,
      total: sql<number>`count(*) over ()`.mapWith(Number),
    })
    .from(comments)
    .innerJoin(projects, eq(projects.id, comments.projectId))
    .leftJoin(users, eq(users.id, comments.userId))
    .leftJoin(sharelinks, eq(sharelinks.id, comments.sharelinkId))
    .leftJoin(trackAudios, onVersion)
    .leftJoin(tracks, onTrack)
    .leftJoin(collections, onCollection)
    .leftJoin(sessions, onSession)
    .where(where)
    .orderBy(
      sql`max(${comments.id}) over (partition by ${aboutType}, ${aboutId}) desc`,
      sql`${trackAudios.version} desc nulls last`,
      sql`${comments.positionMs} asc nulls first`,
      asc(comments.id)
    )
    .limit(limit)
    .offset(offset);

  const ids = rows.map((row) => row.id);
  const replies =
    ids.length === 0
      ? []
      : await db
          .select({
            id: comments.id,
            parentId: comments.parentId,
            createdAt: comments.createdAt,
            unread: unreadBy(comments, userId),
            mentioned: mentions(comments.id, userId),
          })
          .from(comments)
          .where(or(inArray(comments.id, ids), inArray(comments.parentId, ids)))
          .orderBy(asc(comments.id));
  const threads = new Map<number, typeof replies>();
  for (const row of replies) {
    const root = row.parentId ?? row.id;
    threads.set(root, [...(threads.get(root) ?? []), row]);
  }

  return {
    threads: rows.map((row) => {
      const thread = threads.get(row.id) ?? [];
      const unread = thread.filter((comment) => comment.unread);
      return {
        id: row.id,
        targetType: row.targetType,
        targetId: row.targetId,
        content: row.content,
        createdAt: row.createdAt,
        positionMs: row.positionMs,
        resolvedAt: row.resolvedAt,
        fromGuest: row.fromGuest,
        user: row.user,
        via: (row.fromGuest && row.via?.trim()) || null,
        about: { type: row.aboutType, id: row.aboutId, name: row.aboutName },
        version: row.version,
        replyCount: Math.max(0, thread.length - 1),
        lastCommentAt: thread.at(-1)?.createdAt ?? row.createdAt,
        unreadCount: unread.length,
        firstUnreadId: unread[0]?.id ?? null,
        mentionsViewer: unread.some((comment) => comment.mentioned),
      };
    }),
    // An offset past the end has no row to carry the total.
    total:
      rows[0]?.total ??
      (offset === 0
        ? 0
        : (await getFeedback(projectId, userId, { show, limit: 1, offset: 0 }))
            .total),
  };
}

export const feedbackSummarySchema = z.object({
  /** Threads nobody has resolved. */
  open: z.number(),
  /** Comments the caller has not read. */
  unread: z.number(),
  /** Of those, the ones that name the caller. */
  mentions: z.number(),
  /** The newest of them, for marking everything up to it as read. */
  newestUnreadId: z.number().nullable(),
  /** Where the unread ones are. */
  unreadOn: z.array(
    z.object({ type: activityTargetSchema, id: z.number(), unread: z.number() })
  ),
});

/** How much feedback in a project waits on someone, and on what. */
export async function getFeedbackSummary(
  projectId: number,
  userId: string
): Promise<z.infer<typeof feedbackSummarySchema>> {
  const unread = unreadBy(comments, userId);
  const rows = await db
    .select({
      type: aboutType,
      id: aboutId.mapWith(Number),
      open: sql<number>`count(*) filter (where ${comments.parentId} is null and ${comments.resolvedAt} is null)`.mapWith(
        Number
      ),
      unread: sql<number>`count(*) filter (where ${unread})`.mapWith(Number),
      mentions:
        sql<number>`count(*) filter (where ${unread} and ${mentions(comments.id, userId)})`.mapWith(
          Number
        ),
      newestUnreadId: sql<
        number | null
      >`max(${comments.id}) filter (where ${unread})`,
    })
    .from(comments)
    .leftJoin(trackAudios, onVersion)
    .leftJoin(tracks, onTrack)
    .leftJoin(collections, onCollection)
    .leftJoin(sessions, onSession)
    .where(and(eq(comments.projectId, projectId), onSomethingLive))
    .groupBy(sql`1`, sql`2`);

  const total = (key: "open" | "unread" | "mentions") =>
    rows.reduce((sum, row) => sum + row[key], 0);
  const newest = rows.flatMap((row) => row.newestUnreadId ?? []);

  return {
    open: total("open"),
    unread: total("unread"),
    mentions: total("mentions"),
    newestUnreadId: newest.length > 0 ? Math.max(...newest) : null,
    unreadOn: rows
      .filter((row) => row.unread > 0)
      .map(({ type, id, unread }) => ({ type, id, unread })),
  };
}

/** How many comments the user has not read in each of their projects. */
export async function unreadByProject(
  userId: string
): Promise<Map<number, number>> {
  const rows = await db
    .select({ projectId: comments.projectId, unread: count() })
    .from(comments)
    .innerJoin(
      members,
      and(eq(members.projectId, comments.projectId), eq(members.userId, userId))
    )
    .leftJoin(trackAudios, onVersion)
    .leftJoin(tracks, onTrack)
    .leftJoin(collections, onCollection)
    .leftJoin(sessions, onSession)
    .where(and(onSomethingLive, unreadBy(comments, userId)))
    .groupBy(comments.projectId);
  return new Map(rows.map((row) => [row.projectId, row.unread]));
}

export const markReadSchema = z.union([
  z.object({ ids: z.array(z.number().int().positive()).min(1).max(500) }),
  z.object({
    through: z
      .number()
      .int()
      .positive()
      .describe("Every comment in the project up to and including this one."),
  }),
]);

/**
 * Records that the user has had comments on screen. Ids outside the project are
 * passed over, and one already read stays read.
 */
export async function markCommentsRead(
  projectId: number,
  userId: string,
  which: z.infer<typeof markReadSchema>
): Promise<void> {
  await db
    .insert(commentReads)
    .select(
      db
        .select({
          userId: sql<string>`${userId}`.as("user_id"),
          commentId: comments.id,
          createdAt: sql<Date>`now()`.as("created_at"),
        })
        .from(comments)
        .where(
          and(
            eq(comments.projectId, projectId),
            "ids" in which
              ? inArray(comments.id, which.ids)
              : lte(comments.id, which.through),
            unreadBy(comments, userId)
          )
        )
        .orderBy(desc(comments.id))
    )
    .onConflictDoNothing();
}
