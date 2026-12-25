import {
  and,
  count,
  desc,
  eq,
  isNotNull,
  isNull,
  sql,
  type SQLWrapper,
} from "drizzle-orm";
import { unionAll } from "drizzle-orm/pg-core";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { DAY_MS, HOUR_MS } from "../../lib/duration.js";
import { variantKeys } from "../../lib/images.js";
import { isSafeInlineImageMime } from "../../lib/sniff-mime.js";
import { removeStoredFiles } from "../../lib/storage.js";
import { db, type Tx, withTrash } from "../../db/index.js";
import { includeTrash } from "../../db/live-views.js";
import { artworkForProject, withArtwork } from "../../db/queries/artwork.js";
import type { StaticFileKind } from "../../db/queries/assets.js";
import { invalidateMembershipCache } from "../../db/queries/authorization.js";
import { deleteSharelinksForProject } from "../../db/queries/polymorphic-cleanup.js";
import {
  getNewComments,
  newCommentSchema,
} from "../../db/queries/new-comments.js";
import { lastVisitEnd } from "../../db/queries/project-visits.js";
import { seedPriorityLevels } from "../../db/queries/priority-levels.js";
import { seedStatuses } from "../../db/queries/statuses.js";
import { seedRelationTypes } from "../../db/queries/track-relation-types.js";
import { projectPolicy } from "../../db/queries/project-policy.js";
import {
  getProjectSaves,
  projectSaveSchema,
  sessionSaveStats,
} from "../../db/queries/saves.js";
import { countMissingProjectSamples } from "../../db/queries/session-samples.js";
import { releasingProjectUsage } from "../../db/queries/storage-usage.js";
import {
  getNewVersions,
  lockDoomedVersions,
  newVersionsSchema,
  spectrogramKeysForTracksMatching,
} from "../../db/queries/track-audios.js";
import {
  assets,
  attachedAssetSchema,
  attachmentsWithUploadedBy,
} from "../../db/schema/assets.js";
import { collections } from "../../db/schema/collections.js";
import { rawMemberRoleEnum } from "../../db/schema/enums.js";
import { images } from "../../db/schema/images.js";
import {
  invites,
  members,
  type NewProject,
  type Project,
  projects,
  projectSchema,
} from "../../db/schema/projects.js";
import { saves } from "../../db/schema/saves.js";
import { sessions, sessionSchema } from "../../db/schema/sessions.js";
import { trackAudios, tracks } from "../../db/schema/tracks.js";
import { collectionArchivedScope } from "../collection/queries.js";
import { sessionArchivedOf, sessionArchivedScope } from "../session/queries.js";
import { getLastSave, getRecentWork, recentWorkSchema } from "./recent-work.js";
import {
  getQuietTracks,
  quietTrackSchema,
  trackArchivedScope,
} from "../track/queries.js";

const getProjectSchema = projectSchema.extend({
  attachments: z.array(attachedAssetSchema),
  role: z.enum(rawMemberRoleEnum),
});

/**
 * A project with everything its page reads, minus the caller's role — which
 * the request carries, not the row.
 */
export const projectDetailSchema = withArtwork(getProjectSchema);

export type ProjectDetail = Omit<z.infer<typeof projectDetailSchema>, "role">;

export async function getProject(projectId: number): Promise<ProjectDetail> {
  const result = await db.query.projects.findFirst({
    where: { id: projectId },
    with: { attachments: attachmentsWithUploadedBy },
  });

  if (!result) throw new HTTPException(404);

  return { ...result, artwork: await artworkForProject(result) };
}

export const TODAY_RENDER_LIMIT = 12;
export const TODAY_SAVE_LIMIT = 12;
export const QUIET_LIMIT = 8;
const UNASSIGNED_SET_LIMIT = 5;
const RECENT_WORK_LIMIT = 5;
const NEW_COMMENT_LIMIT = 5;

const unassignedSetSchema = sessionSchema
  .pick({
    id: true,
    name: true,
    daw: true,
    dawName: true,
    dawVersion: true,
    tempo: true,
    rootNote: true,
    scale: true,
    tracksCount: true,
    scenesCount: true,
    localFilepath: true,
    localFileUpdatedAt: true,
    updatedAt: true,
  })
  .extend({
    inDit: z.boolean(),
    saveCount: z.number(),
    lastSaveAt: z.date().nullable(),
  });

export const projectCountsSchema = z.object({
  activeTracks: z.number().int().nonnegative(),
  archivedTracks: z.number().int().nonnegative(),
  archivedCollections: z.number().int().nonnegative(),
  activeSessions: z.number().int().nonnegative(),
  unassignedSets: z.number().int().nonnegative(),
  missingSamples: z.number().int().nonnegative(),
  hasSets: z.boolean(),
});

const unassignedSetPredicate = () =>
  and(isNull(sessions.trackId), isNull(sessions.inboxDismissedAt));

/**
 * Summary totals for a project: active tracks, archived tracks and
 * collections, active sessions, unassigned undismissed DAW sets, and distinct
 * missing sample paths. Uses the same predicates as the paginated listings and
 * triage views in three lightweight `COUNT(*)` queries; the archived
 * collections are a subquery of the first.
 */
export async function getProjectCounts(
  projectId: number
): Promise<z.infer<typeof projectCountsSchema>> {
  const archivedCollections = db
    .select({ n: count() })
    .from(collections)
    .where(
      and(eq(collections.projectId, projectId), collectionArchivedScope("only"))
    );
  const [[trackCounts], [sessionCounts], missingSamples] = await Promise.all([
    db
      .select({
        activeTracks:
          sql<number>`count(*) filter (where ${trackArchivedScope(undefined)})`.mapWith(
            Number
          ),
        archivedTracks:
          sql<number>`count(*) filter (where ${trackArchivedScope("only")})`.mapWith(
            Number
          ),
        archivedCollections: sql<number>`(${archivedCollections})`.mapWith(
          Number
        ),
      })
      .from(tracks)
      .where(eq(tracks.projectId, projectId)),
    db
      .select({
        activeSessions:
          sql<number>`count(*) filter (where ${sessionArchivedScope(sessionArchivedOf(undefined, undefined))})`.mapWith(
            Number
          ),
        unassignedSets:
          sql<number>`count(*) filter (where ${unassignedSetPredicate()})`.mapWith(
            Number
          ),
        hasSets: sql<boolean>`count(*) > 0`.mapWith(Boolean),
      })
      .from(sessions)
      .where(eq(sessions.projectId, projectId)),
    countMissingProjectSamples(projectId),
  ]);

  return {
    activeTracks: trackCounts?.activeTracks ?? 0,
    archivedTracks: trackCounts?.archivedTracks ?? 0,
    archivedCollections: trackCounts?.archivedCollections ?? 0,
    activeSessions: sessionCounts?.activeSessions ?? 0,
    unassignedSets: sessionCounts?.unassignedSets ?? 0,
    missingSamples,
    hasSets: sessionCounts?.hasSets ?? false,
  };
}

export const projectSetupSchema = z.object({
  /** Whether any track holds a version to listen to. */
  hasAudio: z.boolean(),
  /** Whether dit has ever recorded a save of one of its sets. */
  hasSaves: z.boolean(),
  /** Whether it has a second member, or an invite nobody has answered yet. */
  hasCompany: z.boolean(),
});

/**
 * How far a project has got with its first steps: something to listen to, a
 * save from dit, and someone to share it with. Three `EXISTS` in one
 * statement, so it costs the same however large the project grows.
 */
export async function getProjectSetup(
  projectId: number
): Promise<z.infer<typeof projectSetupSchema>> {
  const has = (query: SQLWrapper) =>
    sql<boolean>`exists (${query})`.mapWith(Boolean);
  const [setup] = await db
    .select({
      hasAudio: has(
        db
          .select({ one: sql`1` })
          .from(trackAudios)
          .innerJoin(tracks, eq(tracks.id, trackAudios.trackId))
          .where(eq(tracks.projectId, projectId))
      ),
      hasSaves: has(
        db
          .select({ one: sql`1` })
          .from(saves)
          .where(eq(saves.projectId, projectId))
      ),
      hasCompany: sql<boolean>`${has(
        db
          .select({ one: sql`1` })
          .from(members)
          .where(eq(members.projectId, projectId))
          .offset(1)
      )} or ${has(
        db
          .select({ one: sql`1` })
          .from(invites)
          .where(
            and(
              eq(invites.projectId, projectId),
              isNull(invites.acceptedAt),
              isNull(invites.declinedAt)
            )
          )
      )}`.mapWith(Boolean),
    })
    .from(projects)
    .where(eq(projects.id, projectId));

  if (!setup) throw new HTTPException(404);

  return setup;
}

export const projectTodaySchema = z.object({
  /** When this was read: what `PUT /me/visits/{projectId}` is told was seen. */
  readAt: z.date(),
  /** What counts as new: everything at or after this. */
  since: z.date(),
  /**
   * Whether `since` is the end of the reader's last visit. False on their
   * first, when it is the project's own window.
   */
  sinceLastVisit: z.boolean(),
  /** Tracks with a new audio version, a row each. */
  renders: z.array(newVersionsSchema),
  saves: z.array(projectSaveSchema),
  comments: z.array(newCommentSchema),
  /** Everything new, past what the lists hold. */
  counts: z.object({
    renders: z.number(),
    /** How many tracks those versions are on. */
    renderedTracks: z.number(),
    saves: z.number(),
    comments: z.number(),
  }),
  /** What was worked on last, to carry on with. */
  recentWork: z.array(recentWorkSchema),
  /** The project's newest save, and its set. */
  lastSave: recentWorkSchema.shape.lastSave,
  quiet: z.object({ tracks: z.array(quietTrackSchema), total: z.number() }),
  unassignedSets: z.object({
    sessions: z.array(unassignedSetSchema),
    total: z.number(),
  }),
  missingSamples: z.number(),
  /** Whether the project has any set at all, on a track or not. */
  hasSets: z.boolean(),
});

async function getUnassignedSets(projectId: number) {
  const where = and(
    eq(sessions.projectId, projectId),
    unassignedSetPredicate()
  );
  const newestSavedAt = sql`coalesce(
    (select max(${saves.fileUpdatedAt}) from ${saves} where ${saves.sessionId} = ${sessions.id}),
    ${sessions.localFileUpdatedAt},
    ${sessions.updatedAt}
  )`;
  const [rows, [totalRow]] = await Promise.all([
    db
      .select({
        id: sessions.id,
        name: sessions.name,
        daw: sessions.daw,
        dawName: sessions.dawName,
        dawVersion: sessions.dawVersion,
        tempo: sessions.tempo,
        rootNote: sessions.rootNote,
        scale: sessions.scale,
        tracksCount: sessions.tracksCount,
        scenesCount: sessions.scenesCount,
        localFilepath: sessions.localFilepath,
        localFileUpdatedAt: sessions.localFileUpdatedAt,
        updatedAt: sessions.updatedAt,
        repoId: sessions.repoId,
      })
      .from(sessions)
      .where(where)
      .orderBy(desc(newestSavedAt), desc(sessions.id))
      .limit(UNASSIGNED_SET_LIMIT),
    db.select({ total: count() }).from(sessions).where(where),
  ]);
  const stats = await sessionSaveStats(rows.map((r) => r.id));
  return {
    sessions: rows.map(({ repoId, ...row }) => ({
      ...row,
      inDit: repoId != null,
      saveCount: stats.get(row.id)?.saveCount ?? 0,
      lastSaveAt: stats.get(row.id)?.lastSaveAt ?? null,
    })),
    total: totalRow?.total ?? 0,
  };
}

/**
 * What a project's home page reads in one go: what landed since `viewerId` was
 * last here (within the project's window on a first visit), what was worked on
 * last, the tracks nobody has touched for its quiet threshold, and unassigned
 * DAW sets awaiting triage. A threshold of 0 counts nothing quiet.
 *
 * Reading it is not a visit: the sidebar reads it too, and a prefetch may. The
 * page says so itself once it has been in front of somebody (`recordVisit`).
 */
export async function getProjectToday(
  projectId: number,
  viewerId: string
): Promise<z.infer<typeof projectTodaySchema>> {
  const { conventions } = await projectPolicy(projectId);
  const readAt = new Date();
  const now = readAt.getTime();
  const lastVisit = await lastVisitEnd(viewerId, projectId, readAt);
  const since =
    lastVisit ?? new Date(now - conventions.todayNewHours * HOUR_MS);

  const [
    recent,
    revised,
    newComments,
    recentWork,
    lastSave,
    quiet,
    unassignedSets,
    missingSamples,
    [anySet],
  ] = await Promise.all([
    getNewVersions(projectId, since, TODAY_RENDER_LIMIT),
    getProjectSaves(projectId, {
      since,
      liveTracksOnly: true,
      tz: "UTC",
      limit: TODAY_SAVE_LIMIT,
      includeMeta: false,
    }),
    getNewComments(projectId, viewerId, since, NEW_COMMENT_LIMIT),
    getRecentWork(projectId, RECENT_WORK_LIMIT),
    getLastSave(projectId),
    conventions.quietAfterDays > 0
      ? getQuietTracks(projectId, {
          before: new Date(now - conventions.quietAfterDays * DAY_MS),
          limit: QUIET_LIMIT,
        })
      : { tracks: [], total: 0 },
    getUnassignedSets(projectId),
    countMissingProjectSamples(projectId),
    db
      .select({ id: sessions.id })
      .from(sessions)
      .where(eq(sessions.projectId, projectId))
      .limit(1),
  ]);

  return {
    readAt,
    since,
    sinceLastVisit: lastVisit !== null,
    renders: recent.rows,
    saves: revised.saves,
    comments: newComments.comments,
    counts: {
      renders: recent.versions,
      renderedTracks: recent.tracks,
      saves: revised.total,
      comments: newComments.total,
    },
    recentWork,
    lastSave,
    quiet,
    unassignedSets,
    missingSamples,
    hasSets: anySet !== undefined,
  };
}

/**
 * Creates a project with its first membership, its starting priority scale
 * its starting statuses and its starting relation types. A project with no owner is unreachable —
 * nobody can see it, nobody can delete it, and it resolves to no member for
 * authorization — and one with no scale has no level to give its first track,
 * so the inserts share a transaction.
 */
export async function createProject(
  project: NewProject,
  ownerId: string
): Promise<Project> {
  return db
    .transaction(async (tx) => {
      const [result] = await tx
        .insert(projects)
        .values(project)
        .onConflictDoNothing()
        .returning();

      if (!result)
        throw new HTTPException(400, { message: "Project already exists" });

      await tx
        .insert(members)
        .values({ userId: ownerId, projectId: result.id, role: "owner" });
      await seedPriorityLevels(tx, result.id);
      await seedStatuses(tx, result.id);
      await seedRelationTypes(tx, result.id);

      return result;
    })
    .then((result) => {
      invalidateMembershipCache(ownerId, result.id);
      return result;
    });
}

/**
 * Deletes a project's row, and with it everything that cascades from it. Its
 * sessions, tracks and collections go first, in their own statements: all three
 * hold `RESTRICT` keys to `priority_levels` (and track relations to
 * `track_relation_types`), and Postgres fires the project's cascades in
 * trigger-name order, which follows constraint OIDs as strings and so differs
 * between databases. Removing the referencing entities explicitly avoids any
 * OID-dependent cascade collision.
 *
 * Before the first delete it holds the project's assets, their tracks' analysis
 * locks and the versions naming them, in the documented lock order
 * ({@link lockDoomedVersions}). A track's versions name assets of its own
 * project (linking checks it and a move takes them along or drops them), so
 * this reaches every version the cascade removes. A comment on one of them
 * share-locks it and then key-share-locks the project row, so the versions
 * must be held before the project row is deleted. What is in the project's
 * trash goes with it.
 */
export async function deleteProjectRow(tx: Tx, projectId: number) {
  await includeTrash(tx);
  await lockDoomedVersions(tx, eq(assets.projectId, projectId));
  await deleteSharelinksForProject(tx, projectId);
  await tx.delete(sessions).where(eq(sessions.projectId, projectId));
  await tx.delete(tracks).where(eq(tracks.projectId, projectId));
  await tx.delete(collections).where(eq(collections.projectId, projectId));
  return tx.delete(projects).where(eq(projects.id, projectId)).returning();
}

/**
 * Deletes a project and everything scoped to it: collections, tracks and
 * sessions along with members, statuses, uploaded assets and images, and
 * project attachments.
 *
 * The rows cascade, so the paths are read while they still exist and the bytes
 * are removed once the delete has committed. The storage counters cascade
 * nowhere on their own, so the project's own is dropped and every uploader who
 * had bytes here is re-derived around the delete. Its tracks' versions cascade
 * too, taking any spectrogram PNGs they named; those are read the same way,
 * through the track-audio module that owns them.
 */
export async function deleteProject(projectId: number): Promise<Project> {
  const { result, stored, spectrogramKeys } = await releasingProjectUsage(
    projectId,
    () =>
      withTrash(async (tx) => {
        // Hold version + analysis locks first (preserving the documented lock
        // order relative to comments), then lock the project row so concurrent
        // uploads cannot insert new assets or images after we list stored keys.
        await lockDoomedVersions(tx, eq(assets.projectId, projectId));
        await tx
          .select({ id: projects.id })
          .from(projects)
          .where(eq(projects.id, projectId))
          .for("update");

        const stored = await unionAll(
          tx
            .select({
              kind: sql<StaticFileKind>`'asset'`.as("kind"),
              assetPath: assets.assetPath,
              type: assets.type,
            })
            .from(assets)
            .where(eq(assets.projectId, projectId)),
          tx
            .select({
              kind: sql<StaticFileKind>`'image'`.as("kind"),
              assetPath: images.assetPath,
              type: images.type,
            })
            .from(images)
            .where(eq(images.projectId, projectId))
        );
        const spectrogramKeys = await spectrogramKeysForTracksMatching(
          eq(tracks.projectId, projectId),
          tx
        );
        const [result] = await deleteProjectRow(tx, projectId);
        return { result, stored, spectrogramKeys };
      })
  );

  if (!result) throw new HTTPException(404, { message: "Project not found" });

  invalidateMembershipCache(undefined, projectId);

  const keysToRemove: string[] = [];
  for (const { kind, assetPath, type } of stored) {
    keysToRemove.push(assetPath);
    if (kind === "image" || (kind === "asset" && isSafeInlineImageMime(type))) {
      keysToRemove.push(...variantKeys(assetPath));
    }
  }
  keysToRemove.push(...spectrogramKeys);
  await removeStoredFiles(keysToRemove);

  return result;
}

export async function updateProject(
  projectId: number,
  project: Partial<NewProject>
): Promise<Project> {
  const [result] = await db
    .update(projects)
    .set(project)
    .where(eq(projects.id, projectId))
    .returning();

  if (!result) throw new HTTPException(404, { message: "Project not found" });

  return result;
}

/**
 * Archives (or unarchives) a project. `changed` is false when it was already
 * in that state, and then nothing is written.
 */
export async function setProjectArchived(
  projectId: number,
  archived: boolean
): Promise<{ project: Project; changed: boolean }> {
  const [written] = await db
    .update(projects)
    .set({ archivedAt: archived ? new Date() : null })
    .where(
      and(
        eq(projects.id, projectId),
        archived ? isNull(projects.archivedAt) : isNotNull(projects.archivedAt)
      )
    )
    .returning();
  if (written) return { project: written, changed: true };

  const project = await getProjectRow(projectId);
  if (!project) throw new HTTPException(404, { message: "Project not found" });
  return { project, changed: false };
}

/** The bare project row — for diffing before an update. */
export async function getProjectRow(
  projectId: number
): Promise<Project | undefined> {
  const [row] = await db
    .select()
    .from(projects)
    .where(eq(projects.id, projectId));
  return row;
}
