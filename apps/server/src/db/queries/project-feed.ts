import { and, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { db } from "../index.js";
import { activity } from "../schema/activity.js";
import { publicUserMask, users } from "../schema/auth.js";
import { type rawActivityActionEnum } from "../schema/enums.js";
import { members, projects } from "../schema/projects.js";
import { tracks } from "../schema/tracks.js";
import {
  activityTargetSchema,
  type ActivityTarget,
  activityWithUserSchema,
} from "./activity.js";
import {
  nameKey,
  resolveEntityNames,
  withNamesAndComments,
} from "./activity-feed.js";
import { VERSIONS_FIELD } from "./version-activity.js";

type Action = (typeof rawActivityActionEnum)[number];

/** What the feed can be narrowed to. `work` is saves and audio versions. */
const feedKindSchema = z.enum([
  "work",
  "created",
  "updated",
  "comments",
  "archived",
  "deleted",
]);
type FeedKind = z.infer<typeof feedKindSchema>;

const ACTIONS_OF: Record<Exclude<FeedKind, "work">, Action[]> = {
  created: ["created"],
  updated: ["updated"],
  comments: ["commented", "resolved", "reopened"],
  archived: ["archived", "unarchived"],
  deleted: ["deleted", "restored"],
};

/** An activity row, as the trail holds it. */
const changeEntrySchema = activityWithUserSchema.extend({
  kind: z.literal("change"),
});

/** A day's saves and new audio versions on one track, or on one loose set. */
const workEntrySchema = z.object({
  kind: z.literal("work"),
  /** The local day the work was done on, `YYYY-MM-DD`. */
  day: z.string(),
  /** The last of it. */
  createdAt: z.date(),
  entityType: activityTargetSchema,
  entityId: z.number(),
  entityName: z.string(),
  saves: z.number(),
  /** The version numbers added, lowest first. */
  versions: z.array(z.number()),
  /** The names of who added them. */
  addedBy: z.array(z.string()),
});

const feedEntrySchema = z.discriminatedUnion("kind", [
  changeEntrySchema,
  workEntrySchema,
]);
type FeedEntry = z.infer<typeof feedEntrySchema>;

export const projectFeedSchema = z.object({
  entries: z.array(feedEntrySchema),
  /**
   * What the ids in the entries' `changes` are called, keyed `track:<id>`,
   * `project:<id>` and `user:<id>`. One that is gone, or that the reader is
   * not a member of, has no name here.
   */
  names: z.record(z.string(), z.string()),
  /** Pass as `before` for the next, older page; null on the last one. */
  next: z.string().nullable(),
});
export type ProjectFeed = z.infer<typeof projectFeedSchema>;

/**
 * Where a page ends: the entry's time to the microsecond, which a `Date`
 * would round, then which source it is from and its id there. Entries at one
 * instant are ordered by those two, so a page boundary never skips one.
 */
const CURSOR = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6})~([aw])~(\d{1,15})$/;

type Cursor = { at: string; source: "a" | "w"; id: number };

const cursorSchema = z
  .string()
  .regex(CURSOR)
  .transform((raw): Cursor => {
    const [, at, source, id] = CURSOR.exec(raw)!;
    return { at: at!, source: source as Cursor["source"], id: Number(id) };
  });

const cursorOf = ({ at, source, id }: Cursor) => `${at}~${source}~${id}`;

export const feedQuerySchema = z.object({
  entityType: activityTargetSchema.optional(),
  entityId: z.coerce.number().int().positive().optional(),
  kind: feedKindSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  before: cursorSchema.optional(),
  /** The IANA zone the days of work are cut in. */
  tz: z.string().default("UTC"),
});

type FeedQuery = Omit<z.output<typeof feedQuerySchema>, "before"> & {
  before?: Cursor;
};
type Scope = { entityType: ActivityTarget; entityId: number } | null;

/** A timestamp to the microsecond, as text no client library re-reads. */
const exactly = (at: SQL | typeof activity.createdAt) =>
  sql<string>`to_char(${at}, 'YYYY-MM-DD"T"HH24:MI:SS.US')`;

const dateOf = (at: string) => new Date(`${at.slice(0, 23)}Z`);

/** The activity rows of one page, newest first, with where each one sits. */
async function changePage(
  projectId: number,
  scope: Scope,
  { kind, before, limit }: FeedQuery
) {
  if (kind === "work") return [];
  // A version added is in its track's work entry already.
  const versionsAdded = sql`${activity.changes} -> ${VERSIONS_FIELD}::text -> 'from' = 'null'::jsonb`;
  const older = !before
    ? undefined
    : before.source === "a"
      ? sql`(${activity.createdAt}, ${activity.id}) < (${before.at}::timestamp, ${before.id}::int)`
      : sql`${activity.createdAt} < ${before.at}::timestamp`;
  return db
    .select({ id: activity.id, at: exactly(activity.createdAt) })
    .from(activity)
    .where(
      and(
        eq(activity.projectId, projectId),
        scope
          ? and(
              eq(activity.entityType, scope.entityType),
              eq(activity.entityId, scope.entityId)
            )
          : undefined,
        kind ? inArray(activity.action, ACTIONS_OF[kind]) : undefined,
        sql`(${versionsAdded}) is not true`,
        older
      )
    )
    .orderBy(desc(activity.createdAt), desc(activity.id))
    .limit(limit);
}

type WorkRow = {
  subject: number;
  trackId: number | null;
  sessionId: number | null;
  day: string;
  at: string;
  saves: number;
  versions: number[] | null;
  addedBy: string[] | null;
};

/**
 * Saves and audio versions, a row for each track (or each set on no track) and
 * local day. A row is placed by its last save, so one still being worked on is
 * at the top, and its whole day is counted wherever a page is cut.
 *
 * `subject` tells apart two rows at one instant: a track's id doubled, or a
 * set's doubled plus one.
 */
async function workPage(
  projectId: number,
  scope: Scope,
  { kind, before, limit, tz }: FeedQuery
): Promise<WorkRow[]> {
  if (kind !== undefined && kind !== "work") return [];
  if (scope && scope.entityType !== "track" && scope.entityType !== "session") {
    return [];
  }
  const ofSet = scope?.entityType === "session";
  const saveScope = !scope
    ? sql`true`
    : ofSet
      ? sql`s.id = ${scope.entityId}`
      : sql`s.track_id = ${scope.entityId}`;
  const versionScope = !scope
    ? sql`true`
    : ofSet
      ? sql`false`
      : sql`t.id = ${scope.entityId}`;
  // A page's rows end at or before the cursor, but a row's own saves can be
  // from any time that day, so only whole later days can be left out.
  const until = (column: SQL) =>
    before
      ? sql`${column} < ${before.at}::timestamp + interval '1 day'`
      : sql`true`;
  const older = !before
    ? sql`true`
    : before.source === "a"
      ? sql`max(at) <= ${before.at}::timestamp`
      : sql`(max(at), subject) < (${before.at}::timestamp, ${before.id}::bigint)`;

  const { rows } = await db.execute<WorkRow>(sql`
    with work as (
      select
        ${ofSet ? sql`null::int` : sql`s.track_id`} as track_id,
        ${ofSet ? sql`s.id` : sql`case when s.track_id is null then s.id end`} as session_id,
        sv.file_updated_at as at, true as saved, null::int as version, null::text as added_by
      from saves sv join sessions s on s.id = sv.session_id
      where sv.project_id = ${projectId} and ${saveScope} and ${until(sql`sv.file_updated_at`)}
      union all
      select t.id, null, ta.created_at, false, ta.version, u.name
      from track_audios ta
        join tracks t on t.id = ta.track_id
        join assets a on a.id = ta.asset_id
        left join users u on u.id = a.created_by_user
      where t.project_id = ${projectId} and ${versionScope} and ${until(sql`ta.created_at`)}
    ), placed as (
      select *,
        coalesce(track_id::bigint * 2, session_id::bigint * 2 + 1) as subject,
        to_char((at at time zone 'UTC') at time zone ${tz}, 'YYYY-MM-DD') as day
      from work
    )
    select
      subject::float8 as "subject", track_id as "trackId", session_id as "sessionId", day,
      ${exactly(sql`max(at)`)} as "at",
      (count(*) filter (where saved))::int as "saves",
      array_agg(version order by version) filter (where version is not null) as "versions",
      array_agg(distinct added_by) filter (where added_by is not null) as "addedBy"
    from placed
    group by subject, track_id, session_id, day
    having ${older}
    order by max(at) desc, subject desc
    limit ${limit}
  `);
  return rows;
}

const PROJECT_ID = "projectId";
const TRACK_ID = "trackId";
const OWNER = "owner";

/** The names the ids inside `changes` stand for, of those `viewerId` may read. */
async function namesInChanges(
  changes: (Record<string, { from: unknown; to: unknown }> | null)[],
  viewerId: string
): Promise<Record<string, string>> {
  const idsOf = (field: string) => [
    ...new Set(
      changes.flatMap((change) => {
        const moved = change?.[field];
        return moved ? [moved.from, moved.to] : [];
      })
    ),
  ];
  const isId = (id: unknown): id is number => Number.isInteger(id);
  const trackIds = idsOf(TRACK_ID).filter(isId);
  const projectIds = idsOf(PROJECT_ID).filter(isId);
  const userIds = idsOf(OWNER).filter((id) => typeof id === "string");

  const [trackRows, projectRows, userRows] = await Promise.all([
    trackIds.length === 0
      ? []
      : db
          .select({ id: tracks.id, name: tracks.title })
          .from(tracks)
          .innerJoin(
            members,
            and(
              eq(members.projectId, tracks.projectId),
              eq(members.userId, viewerId)
            )
          )
          .where(inArray(tracks.id, trackIds)),
    projectIds.length === 0
      ? []
      : db
          .select({ id: projects.id, name: projects.name })
          .from(projects)
          .innerJoin(
            members,
            and(
              eq(members.projectId, projects.id),
              eq(members.userId, viewerId)
            )
          )
          .where(inArray(projects.id, projectIds)),
    userIds.length === 0
      ? []
      : db
          .select({ id: users.id, name: users.name })
          .from(users)
          .where(inArray(users.id, userIds)),
  ]);

  return Object.fromEntries([
    ...trackRows.map((row) => [`track:${row.id}`, row.name]),
    ...projectRows.map((row) => [`project:${row.id}`, row.name]),
    ...userRows.map((row) => [`user:${row.id}`, row.name]),
  ]);
}

/**
 * What happened in a project, newest first, for a person to read: the activity
 * trail, with the saves and new audio versions grouped by track and day in
 * place of a row for each. Scoped to one entity when `entityType` and `entityId` are
 * given. Older pages are read by passing `next` back as `before`.
 */
export async function getProjectFeed(
  projectId: number,
  viewerId: string,
  query: FeedQuery
): Promise<ProjectFeed> {
  const scope: Scope =
    query.entityType && query.entityId
      ? { entityType: query.entityType, entityId: query.entityId }
      : null;
  // One past the page from each source, to know whether there is another.
  const wanted = { ...query, limit: query.limit + 1 };
  const [changes, work] = await Promise.all([
    changePage(projectId, scope, wanted),
    workPage(projectId, scope, wanted),
  ]);

  const placed = [
    ...changes.map((row) => ({ source: "a" as const, at: row.at, row })),
    ...work.map((row) => ({ source: "w" as const, at: row.at, row })),
  ].sort((a, b) => {
    if (a.at !== b.at) return a.at < b.at ? 1 : -1;
    if (a.source !== b.source) return a.source === "a" ? -1 : 1;
    return idOf(b) - idOf(a);
  });
  const page = placed.slice(0, query.limit);
  const last = page.at(-1);

  const changeIds = page.flatMap((item) =>
    item.source === "a" ? [item.row.id] : []
  );
  const rows =
    changeIds.length === 0
      ? []
      : await db.query.activity.findMany({
          where: { id: { in: changeIds } },
          with: { user: { columns: publicUserMask } },
        });
  const [named, workNames, names] = await Promise.all([
    withNamesAndComments(rows),
    resolveEntityNames(
      page.flatMap((item) => (item.source === "w" ? [subjectOf(item.row)] : []))
    ),
    namesInChanges(
      rows.map((row) => row.changes),
      viewerId
    ),
  ]);
  const byId = new Map(named.map((row) => [row.id, row]));

  return {
    entries: page.flatMap((item): FeedEntry[] => {
      if (item.source === "a") {
        const row = byId.get(item.row.id);
        return row ? [{ kind: "change", ...row }] : [];
      }
      const subject = subjectOf(item.row);
      const entityName = workNames.get(
        nameKey(subject.entityType, subject.entityId)
      );
      if (entityName === undefined) return [];
      return [
        {
          kind: "work",
          ...subject,
          entityName,
          day: item.row.day,
          createdAt: dateOf(item.at),
          saves: item.row.saves,
          versions: item.row.versions ?? [],
          addedBy: item.row.addedBy ?? [],
        },
      ];
    }),
    names,
    next:
      placed.length > page.length && last
        ? cursorOf({ at: last.at, source: last.source, id: idOf(last) })
        : null,
  };
}

const idOf = (
  item: { source: "a"; row: { id: number } } | { source: "w"; row: WorkRow }
) => (item.source === "a" ? item.row.id : item.row.subject);

const subjectOf = (
  row: WorkRow
): { entityType: ActivityTarget; entityId: number } =>
  row.trackId !== null
    ? { entityType: "track", entityId: row.trackId }
    : { entityType: "session", entityId: row.sessionId! };
