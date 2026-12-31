import {
  and,
  count,
  eq,
  gt,
  inArray,
  isNull,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { COMMENT_TARGETS, ENTITIES } from "../../entities/index.js";
import { DAY_MS } from "../../lib/duration.js";
import { ApiError } from "../../lib/http.js";
import {
  hashSharePassword,
  isUnlocked,
  signUnlock,
  verifySharePassword,
} from "../../lib/share-password.js";
import { db, type Tx } from "../index.js";
import { isUniqueViolation } from "../unique-violation.js";
import { isForeignKeyViolation } from "../unique-violation.js";
import { type Asset, assets } from "../schema/assets.js";
import { users } from "../schema/auth.js";
import { collections, collectionTracks } from "../schema/collections.js";
import { type Comment, comments } from "../schema/comments.js";
import { projects } from "../schema/projects.js";
import {
  SHARELINK_ENTITIES,
  SHARELINK_TYPES,
  type Sharelink,
  sharelinks,
  sharelinkSchema,
  sharelinkSnapshotTrackAudios,
} from "../schema/sharelinks.js";
import {
  type LazyTrackAudioColumn,
  type TrackAudio,
  trackAudios,
  sharedTrackAudioColumns,
  trackAudioSchema,
  tracks,
} from "../schema/tracks.js";
import {
  type Artwork,
  artworkJsonFromPath,
  artworkSchema,
  trackImagePathSql,
} from "./artwork.js";
import { isMemberAtLeast } from "./authorization.js";
import { projectPolicy } from "./project-policy.js";
import {
  createComment,
  deleteComment,
  getCommentsForTarget,
  updateComment,
} from "./comments.js";
import { isOutstandingAnalysis } from "./track-audio-queue.js";

type SharelinkTrackAudio = Omit<
  TrackAudio,
  | "primaryPinned"
  | "bouncedFromSaveId"
  | "label"
  | "note"
  | Exclude<LazyTrackAudioColumn, "audioPeaks">
> &
  Pick<Asset, "name" | "type" | "size" | "assetPath"> & {
    analysisOutstanding: boolean;
  };

type SharelinkTrackQueryOptions = {
  includeAudioPeaks?: boolean;
};

/**
 * Converts top-level nullable DB fields to `undefined` without recursing into
 * nested arrays such as `audioPeaks`.
 */
function shallowNullsToUndefined<T extends Record<string, unknown>>(obj: T) {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    out[key] = value === null ? undefined : value;
  }
  return out;
}

function mapSharelinkTrackRow(row: {
  id: number;
  title: string | null;
  artists: string[] | null;
  position?: number | null;
  trackAudio: Record<string, unknown> | null;
}): SharelinkTrack {
  return {
    id: row.id,
    title: row.title ?? undefined,
    artists: row.artists ?? [],
    ...(row.position !== undefined && {
      position: row.position ?? undefined,
    }),
    trackAudio: row.trackAudio
      ? (shallowNullsToUndefined(
          row.trackAudio
        ) as Partial<SharelinkTrackAudio>)
      : {},
  };
}

function sharelinkTrackAudioSelection(options?: SharelinkTrackQueryOptions) {
  const assetColumns = {
    name: assets.name,
    type: assets.type,
    size: assets.size,
    assetPath: assets.assetPath,
  };
  return options?.includeAudioPeaks
    ? {
        ...sharedTrackAudioColumns({ includeAudioPeaks: true }),
        ...assetColumns,
      }
    : {
        ...sharedTrackAudioColumns(),
        ...assetColumns,
      };
}

async function getSharelinkTracksInCollection(
  collectionId: number,
  options?: SharelinkTrackQueryOptions
): Promise<SharelinkTrack[]> {
  const preLinks = await db
    .select({
      id: tracks.id,
      title: tracks.title,
      artists: tracks.artists,
      position: collectionTracks.trackNumber,
      trackAudio: sharelinkTrackAudioSelection(options),
    })
    .from(tracks)
    .leftJoin(collectionTracks, eq(tracks.id, collectionTracks.trackId))
    .leftJoin(collections, eq(collections.id, collectionTracks.collectionId))
    .leftJoin(
      trackAudios,
      and(eq(tracks.id, trackAudios.trackId), eq(trackAudios.isPrimary, true))
    )
    .leftJoin(assets, eq(trackAudios.assetId, assets.id))
    .where(eq(collections.id, collectionId))
    .orderBy(sql`${collectionTracks.trackNumber} NULLS LAST`, tracks.id);

  return preLinks.map(mapSharelinkTrackRow);
}

/** A shared track's primary version, or nothing while it has no audio. */
async function getSharelinkTrack(
  trackId: number,
  options?: SharelinkTrackQueryOptions
): Promise<SharelinkTrack[]> {
  // A standalone track share has nothing to order against — `position` only
  // means something inside a collection, which `getSharelinkTracksInCollection`
  // handles separately.
  const rows = await db
    .select({
      id: tracks.id,
      title: tracks.title,
      artists: tracks.artists,
      trackAudio: sharelinkTrackAudioSelection(options),
    })
    .from(tracks)
    .leftJoin(trackAudios, eq(trackAudios.trackId, tracks.id))
    .leftJoin(assets, eq(trackAudios.assetId, assets.id))
    .where(and(eq(trackAudios.isPrimary, true), eq(tracks.id, trackId)));

  return rows.map(mapSharelinkTrackRow);
}

type SharelinkTrack = {
  id: number;
  title?: string;
  artists: string[];
  position?: number;
  trackAudio: Partial<SharelinkTrackAudio>;
};

/** A shared track once its cover has been resolved — what a guest reads, since
 *  the share page tints itself from the artwork it cannot otherwise fetch. */
type SharelinkTrackWithArtwork = SharelinkTrack & {
  artwork: Artwork | null;
};

type SharelinkEntity = Sharelink["entityType"];

const sharelinkTrackAudioSchema = trackAudioSchema
  .omit({
    primaryPinned: true,
    bouncedFromSaveId: true,
    label: true,
    note: true,
  })
  .extend({
    name: z.string(),
    type: z.string(),
    size: z.number(),
    assetPath: z.string(),
    // Carried on guest share page loads (`GET /share/:token`) so waveforms
    // render in one round trip without exposing the project measures route.
    audioPeaks: z.array(z.number()).nullable(),
  })
  .partial();

const sharelinkTrackSchema = z.object({
  id: z.number(),
  title: z.string().optional(),
  artists: z.array(z.string()),
  position: z.number().optional(),
  trackAudio: sharelinkTrackAudioSchema,
  artwork: artworkSchema.nullable(),
});

const readableSharelinkSchema = sharelinkSchema.extend({
  title: z.string().optional(),
  /** The artists everything shared is credited to, or else the project's name. */
  by: z.string(),
  tracks: z.array(sharelinkTrackSchema),
});

/** The response for `GET /share/:token`: the row, plus a resolved display
 * title, whose music it is, and the tracks it currently grants access to. What
 * a file was uploaded as and where it is stored are left out. */
export const sharelinkWithTracksSchema = readableSharelinkSchema.extend({
  tracks: z.array(
    sharelinkTrackSchema.extend({
      trackAudio: sharelinkTrackAudioSchema.omit({
        name: true,
        assetPath: true,
      }),
    })
  ),
});

/** A link as the people managing it read it: what a guest reads, and what is
 * the team's alone. The password itself is never among it. */
export const managedSharelinkSchema = readableSharelinkSchema.extend({
  /** What the shared track or collection is called in the project. */
  entityTitle: z.string(),
  label: z.string().nullable(),
  createdByName: z.string().nullable(),
  hasPassword: z.boolean(),
  /** False while the link is turned off. */
  enabled: z.boolean(),
  openCount: z.number().int(),
  lastOpenedAt: z.date().nullable(),
  /** Comments written through this link. */
  commentCount: z.number().int(),
});

export type ManagedSharelink = z.infer<typeof managedSharelinkSchema>;

/**
 * Who is asking for a share: their user id when they hold a session, and the
 * unlock cookie when they sent one. Neither is a stranger, whom a link with a
 * password turns away.
 */
export type ShareVisitor = { userId?: string | null; unlock?: string };

/**
 * The row for a token whatever state it is in, turned off or expired included:
 * what managing a link reads, since an editor may turn one back on or extend it.
 */
async function findSharelinkRow(token: string) {
  const [result] = await db
    .select()
    .from(sharelinks)
    .where(eq(sharelinks.token, token));
  if (!result) throw new HTTPException(404);
  return result;
}

/** Whether `userId` is on the team of the project the link shares from. */
async function isTeamMember(
  sharelink: Sharelink,
  userId: string | null | undefined
): Promise<boolean> {
  if (!userId) return false;
  const projectId = await ENTITIES[sharelink.entityType].projectIdFor(
    sharelink.entityId
  );
  return projectId != null && isMemberAtLeast(userId, projectId, "viewer");
}

/** The row of a link that works, rejecting one turned off and then an expired one. */
async function workingSharelinkRow(token: string) {
  const result = await findSharelinkRow(token);
  if (result.revokedAt) {
    throw new ApiError(410, {
      code: "revoked",
      message: "This share link was turned off",
    });
  }
  if (result.expiresAt.getTime() < Date.now()) {
    throw new ApiError(410, {
      code: "expired",
      message: "This share link has expired",
    });
  }
  return result;
}

/**
 * What every guest-facing request reads first, the page and each file and
 * comment behind it alike. A link with a password answers 403
 * `password_required` until the visitor has unlocked it; the team, who can
 * play everything in the app anyway, are not asked.
 */
async function getSharelinkRow(token: string, visitor: ShareVisitor) {
  const sharelink = await workingSharelinkRow(token);
  if (
    sharelink.passwordHash &&
    !isUnlocked(token, sharelink.passwordHash, visitor.unlock) &&
    !(await isTeamMember(sharelink, visitor.userId))
  ) {
    throw new ApiError(403, {
      code: "password_required",
      message: "This share link asks for a password",
    });
  }
  return sharelink;
}

/**
 * Checks a visitor's password and answers with the unlock to keep in their
 * cookie, or null for a link that asks for none.
 */
export async function unlockSharelink(
  token: string,
  password: string
): Promise<string | null> {
  const { passwordHash } = await workingSharelinkRow(token);
  if (!passwordHash) return null;
  if (!(await verifySharePassword(passwordHash, password))) {
    throw new ApiError(403, {
      code: "wrong_password",
      message: "That password isn't right",
    });
  }
  return signUnlock(token, passwordHash);
}

/** Counts a visit from outside the team. Who it was is not kept. */
export async function recordShareOpen(token: string, visitor: ShareVisitor) {
  const sharelink = await getSharelinkRow(token, visitor);
  if (await isTeamMember(sharelink, visitor.userId)) return;
  await db
    .update(sharelinks)
    .set({
      openCount: sql`${sharelinks.openCount} + 1`,
      lastOpenedAt: new Date(),
      updatedAt: sql`${sharelinks.updatedAt}`,
    })
    .where(eq(sharelinks.id, sharelink.id));
}

async function liveEntityTitle(
  entityType: SharelinkEntity,
  entityId: number
): Promise<string | undefined> {
  const [row] =
    entityType === "track"
      ? await db
          .select({ title: tracks.title })
          .from(tracks)
          .where(eq(tracks.id, entityId))
      : await db
          .select({ title: collections.title })
          .from(collections)
          .where(eq(collections.id, entityId));
  return row?.title ?? undefined;
}

async function liveEntityTracks(
  entityType: SharelinkEntity,
  entityId: number,
  options?: SharelinkTrackQueryOptions
): Promise<SharelinkTrack[]> {
  return entityType === "collection"
    ? getSharelinkTracksInCollection(entityId, options)
    : getSharelinkTrack(entityId, options);
}

/** The name of the project a track or collection is in. */
async function projectNameOf(
  entityType: SharelinkEntity,
  entityId: number
): Promise<string> {
  const table = entityType === "track" ? tracks : collections;
  const [row] = await db
    .select({ name: projects.name })
    .from(projects)
    .innerJoin(table, eq(table.projectId, projects.id))
    .where(eq(table.id, entityId));
  return row?.name ?? "";
}

/**
 * Whose music a share is: the artists when every track is credited to the same
 * ones, and otherwise the project it comes from.
 */
async function shareByline(
  entityType: SharelinkEntity,
  entityId: number,
  trackList: { artists: string[] }[]
): Promise<string> {
  const credits = new Set(trackList.map(({ artists }) => artists.join(", ")));
  const [only] = credits;
  return credits.size === 1 && only
    ? only
    : projectNameOf(entityType, entityId);
}

/** Whoever created the link must have been able to edit the entity it shares. */
async function assertMayManage(
  entityType: SharelinkEntity,
  entityId: number,
  actorId: string
): Promise<number> {
  const projectId = await ENTITIES[entityType].projectIdFor(entityId);
  if (projectId == null) {
    throw new HTTPException(404, { message: `${entityType} not found` });
  }
  if (!(await isMemberAtLeast(actorId, projectId, "editor"))) {
    throw new HTTPException(403, {
      message: "Only a project editor can manage a share link for this",
    });
  }
  return projectId;
}

async function assertMayManageSharelink(sharelink: Sharelink, actorId: string) {
  await assertMayManage(sharelink.entityType, sharelink.entityId, actorId);
}

/** What anyone who may read the link is told; parsing through the schema keeps
 *  the columns it omits (the password hash, the label) out of every body. */
async function readableSharelink(
  sharelink: Sharelink,
  options?: SharelinkTrackQueryOptions
) {
  const trackList = await getSharelinkTracks(sharelink, options);
  const title =
    sharelink.snapshotTitle ??
    (sharelink.shareType === "connected"
      ? await liveEntityTitle(sharelink.entityType, sharelink.entityId)
      : undefined);

  return {
    ...sharelinkSchema.parse(sharelink),
    title,
    by: await shareByline(sharelink.entityType, sharelink.entityId, trackList),
    tracks: trackList,
  };
}

/**
 * What a guest reads. A track's file goes without the name it was uploaded
 * under, which can say what the title does not, and its stored key, which only
 * the team can use. The editor-facing reads keep both.
 */
export async function getSharelink(token: string, visitor: ShareVisitor = {}) {
  const sharelink = await getSharelinkRow(token, visitor);
  const response = await readableSharelink(sharelink, {
    includeAudioPeaks: true,
  });
  return {
    ...response,
    tracks: response.tracks.map((track) => ({
      ...track,
      trackAudio: {
        ...track.trackAudio,
        name: undefined,
        assetPath: undefined,
      },
    })),
  };
}

/** The links matching `where`, oldest first, as the people managing them see them. */
async function managedSharelinks(
  where: SQL | undefined
): Promise<ManagedSharelink[]> {
  const written = db
    .select({
      sharelinkId: comments.sharelinkId,
      commentCount: count().as("comment_count"),
    })
    .from(comments)
    .groupBy(comments.sharelinkId)
    .as("written");
  const rows = await db
    .select({
      sharelink: sharelinks,
      createdByName: users.name,
      commentCount: written.commentCount,
      entityTitle: sql<string | null>`case ${sharelinks.entityType}
        when 'track' then (select ${tracks.title} from ${tracks} where ${tracks.id} = ${sharelinks.entityId})
        else (select ${collections.title} from ${collections} where ${collections.id} = ${sharelinks.entityId})
      end`,
    })
    .from(sharelinks)
    .leftJoin(users, eq(users.id, sharelinks.createdBy))
    .leftJoin(written, eq(written.sharelinkId, sharelinks.id))
    .where(where)
    .orderBy(sharelinks.createdAt, sharelinks.id);

  return Promise.all(
    rows.map(
      async ({ sharelink, createdByName, commentCount, entityTitle }) => ({
        ...(await readableSharelink(sharelink)),
        entityTitle: entityTitle ?? "",
        label: sharelink.label,
        createdByName,
        hasPassword: sharelink.passwordHash !== null,
        enabled: sharelink.revokedAt === null,
        openCount: sharelink.openCount,
        lastOpenedAt: sharelink.lastOpenedAt,
        commentCount: commentCount ?? 0,
      })
    )
  );
}

async function managedSharelink(id: number): Promise<ManagedSharelink> {
  const [link] = await managedSharelinks(eq(sharelinks.id, id));
  if (!link) throw new HTTPException(404);
  return link;
}

/** The working collection links in `projectId` a track is played through. */
const reachesTrack = (trackId: number, projectId: number) =>
  and(
    eq(sharelinks.entityType, "collection"),
    isNull(sharelinks.revokedAt),
    gt(sharelinks.expiresAt, new Date()),
    // A track moved here can still be in a snapshot of its old project's.
    inArray(
      sharelinks.entityId,
      db
        .select({ id: collections.id })
        .from(collections)
        .where(eq(collections.projectId, projectId))
    ),
    or(
      and(
        eq(sharelinks.shareType, "connected"),
        inArray(
          sharelinks.entityId,
          db
            .select({ id: collectionTracks.collectionId })
            .from(collectionTracks)
            .where(eq(collectionTracks.trackId, trackId))
        )
      ),
      inArray(
        sharelinks.id,
        db
          .select({ id: sharelinkSnapshotTrackAudios.sharelinkId })
          .from(sharelinkSnapshotTrackAudios)
          .innerJoin(
            trackAudios,
            eq(trackAudios.id, sharelinkSnapshotTrackAudios.trackAudioId)
          )
          .where(eq(trackAudios.trackId, trackId))
      )
    )
  );

/**
 * Every link an entity has, turned off and expired ones included, since those
 * are what an editor comes to turn back on or extend. A track's list also has
 * the working links of the collections it is shared through.
 */
export async function listSharelinks(
  entityType: SharelinkEntity,
  entityId: number,
  actorId: string
) {
  const projectId = await assertMayManage(entityType, entityId, actorId);

  return managedSharelinks(
    or(
      and(
        eq(sharelinks.entityType, entityType),
        eq(sharelinks.entityId, entityId)
      ),
      entityType === "track" ? reachesTrack(entityId, projectId) : undefined
    )
  );
}

/** Every link to anything in a project. The caller has checked the role. */
export async function listProjectSharelinks(projectId: number) {
  const inProject = (table: typeof tracks | typeof collections) =>
    db
      .select({ id: table.id })
      .from(table)
      .where(eq(table.projectId, projectId));

  return managedSharelinks(
    or(
      and(
        eq(sharelinks.entityType, "track"),
        inArray(sharelinks.entityId, inProject(tracks))
      ),
      and(
        eq(sharelinks.entityType, "collection"),
        inArray(sharelinks.entityId, inProject(collections))
      )
    )
  );
}

/**
 * The cover each track shows, by track id, resolved through the same own →
 * collection → project chain the rest of the app uses. A guest cannot read
 * `/static` at all, so the share response carries the resolved cover and the
 * share's own image route serves the bytes.
 */
async function artworkByTrackId(trackIds: number[]) {
  const ids = [...new Set(trackIds)];
  if (ids.length === 0) return new Map<number, Artwork | null>();

  const rows = await db
    .select({
      id: tracks.id,
      artwork: artworkJsonFromPath(
        trackImagePathSql(tracks.image, tracks.id, tracks.projectId)
      ),
    })
    .from(tracks)
    .where(inArray(tracks.id, ids));

  return new Map(rows.map((row) => [row.id, row.artwork ?? null]));
}

async function withArtwork(
  trackList: SharelinkTrack[]
): Promise<SharelinkTrackWithArtwork[]> {
  const covers = await artworkByTrackId(
    trackList
      .map((track) => track.trackAudio.trackId)
      .filter((id) => id != null)
  );

  return trackList.map((track) => ({
    ...track,
    artwork:
      (track.trackAudio.trackId != null
        ? covers.get(track.trackAudio.trackId)
        : null) ?? null,
  }));
}

function withSharelinkAnalysisOutstanding(
  tracksList: SharelinkTrackWithArtwork[]
): SharelinkTrackWithArtwork[] {
  return tracksList.map((track) =>
    track.trackAudio.id == null
      ? track
      : {
          ...track,
          trackAudio: {
            ...track.trackAudio,
            analysisOutstanding: isOutstandingAnalysis(
              track.trackAudio.analysisVersion ?? null
            ),
          },
        }
  );
}

async function getSharelinkTracks(
  sharelink: Sharelink,
  options?: SharelinkTrackQueryOptions
): Promise<SharelinkTrackWithArtwork[]> {
  if (sharelink.shareType === "connected") {
    return withSharelinkAnalysisOutstanding(
      await withArtwork(
        await liveEntityTracks(
          sharelink.entityType,
          sharelink.entityId,
          options
        )
      )
    );
  }

  const snapshotTracks = await db
    .select({
      id: sharelinkSnapshotTrackAudios.trackAudioId,
      position: sharelinkSnapshotTrackAudios.position,
      title: sharelinkSnapshotTrackAudios.title,
      artists: sharelinkSnapshotTrackAudios.artists,
      artwork: artworkJsonFromPath(sharelinkSnapshotTrackAudios.image),
      trackAudio: sharelinkTrackAudioSelection(options),
    })
    .from(sharelinkSnapshotTrackAudios)
    .leftJoin(
      trackAudios,
      eq(sharelinkSnapshotTrackAudios.trackAudioId, trackAudios.id)
    )
    .leftJoin(assets, eq(trackAudios.assetId, assets.id))
    .where(eq(sharelinkSnapshotTrackAudios.sharelinkId, sharelink.id))
    .orderBy(sharelinkSnapshotTrackAudios.position);

  // The cover comes from the path frozen into the row, not from the track,
  // which may have been re-covered since. A row with none had none when the
  // snapshot was taken.
  return withSharelinkAnalysisOutstanding(
    snapshotTracks.map(({ artwork, ...track }) => ({
      ...mapSharelinkTrackRow(track),
      artwork: artwork ?? null,
    }))
  );
}

const NOT_IN_SHARE_MESSAGE = "That track is not part of this share";

/**
 * Resolves only the stream metadata (`title`, `assetPath`, `type`, `name`) for
 * a single track audio granted by `token`, without scanning other tracks in the
 * share or reading lazy analysis columns.
 */
export async function resolveSharelinkStreamTrack(
  token: string,
  trackAudioId: number,
  visitor: ShareVisitor = {}
) {
  const sharelink = await getSharelinkRow(token, visitor);

  const [row] =
    sharelink.shareType === "snapshot"
      ? await db
          .select({
            title: sharelinkSnapshotTrackAudios.title,
            assetPath: assets.assetPath,
            type: assets.type,
            name: assets.name,
          })
          .from(sharelinkSnapshotTrackAudios)
          .leftJoin(
            trackAudios,
            eq(sharelinkSnapshotTrackAudios.trackAudioId, trackAudios.id)
          )
          .leftJoin(assets, eq(trackAudios.assetId, assets.id))
          .where(
            and(
              eq(sharelinkSnapshotTrackAudios.sharelinkId, sharelink.id),
              eq(sharelinkSnapshotTrackAudios.trackAudioId, trackAudioId)
            )
          )
          .limit(1)
      : sharelink.entityType === "track"
        ? await db
            .select({
              title: tracks.title,
              assetPath: assets.assetPath,
              type: assets.type,
              name: assets.name,
            })
            .from(tracks)
            .innerJoin(
              trackAudios,
              and(
                eq(trackAudios.trackId, tracks.id),
                eq(trackAudios.isPrimary, true),
                eq(trackAudios.id, trackAudioId)
              )
            )
            .leftJoin(assets, eq(trackAudios.assetId, assets.id))
            .where(eq(tracks.id, sharelink.entityId))
            .limit(1)
        : await db
            .select({
              title: tracks.title,
              assetPath: assets.assetPath,
              type: assets.type,
              name: assets.name,
            })
            .from(collectionTracks)
            .innerJoin(tracks, eq(tracks.id, collectionTracks.trackId))
            .innerJoin(
              trackAudios,
              and(
                eq(trackAudios.trackId, tracks.id),
                eq(trackAudios.isPrimary, true),
                eq(trackAudios.id, trackAudioId)
              )
            )
            .leftJoin(assets, eq(trackAudios.assetId, assets.id))
            .where(eq(collectionTracks.collectionId, sharelink.entityId))
            .limit(1);

  if (!row) {
    throw new HTTPException(404, { message: NOT_IN_SHARE_MESSAGE });
  }

  return {
    sharelink,
    track: {
      title: row.title ?? undefined,
      assetPath: row.assetPath ?? undefined,
      type: row.type ?? undefined,
      name: row.name ?? undefined,
    },
  };
}

/**
 * Resolves only the cover artwork for a single track audio granted by `token`,
 * without scanning other tracks in the share or reading lazy analysis columns.
 */
export async function resolveSharelinkCoverTrack(
  token: string,
  trackAudioId: number,
  visitor: ShareVisitor = {}
) {
  const sharelink = await getSharelinkRow(token, visitor);

  const [row] =
    sharelink.shareType === "snapshot"
      ? await db
          .select({
            artwork: artworkJsonFromPath(sharelinkSnapshotTrackAudios.image),
          })
          .from(sharelinkSnapshotTrackAudios)
          .where(
            and(
              eq(sharelinkSnapshotTrackAudios.sharelinkId, sharelink.id),
              eq(sharelinkSnapshotTrackAudios.trackAudioId, trackAudioId)
            )
          )
          .limit(1)
      : sharelink.entityType === "track"
        ? await db
            .select({
              artwork: artworkJsonFromPath(
                trackImagePathSql(tracks.image, tracks.id, tracks.projectId)
              ),
            })
            .from(tracks)
            .innerJoin(
              trackAudios,
              and(
                eq(trackAudios.trackId, tracks.id),
                eq(trackAudios.isPrimary, true),
                eq(trackAudios.id, trackAudioId)
              )
            )
            .where(eq(tracks.id, sharelink.entityId))
            .limit(1)
        : await db
            .select({
              artwork: artworkJsonFromPath(
                trackImagePathSql(tracks.image, tracks.id, tracks.projectId)
              ),
            })
            .from(collectionTracks)
            .innerJoin(tracks, eq(tracks.id, collectionTracks.trackId))
            .innerJoin(
              trackAudios,
              and(
                eq(trackAudios.trackId, tracks.id),
                eq(trackAudios.isPrimary, true),
                eq(trackAudios.id, trackAudioId)
              )
            )
            .where(eq(collectionTracks.collectionId, sharelink.entityId))
            .limit(1);

  if (!row) {
    throw new HTTPException(404, { message: NOT_IN_SHARE_MESSAGE });
  }

  return { sharelink, artwork: row.artwork ?? null };
}

/**
 * Lightweight membership check confirming `trackAudioId` belongs to `sharelink`
 * without reading asset paths, artwork, or analysis columns.
 */
async function assertSharelinkContainsTrackAudio(
  sharelink: Sharelink,
  trackAudioId: number
) {
  const [row] =
    sharelink.shareType === "snapshot"
      ? await db
          .select({ id: sharelinkSnapshotTrackAudios.trackAudioId })
          .from(sharelinkSnapshotTrackAudios)
          .where(
            and(
              eq(sharelinkSnapshotTrackAudios.sharelinkId, sharelink.id),
              eq(sharelinkSnapshotTrackAudios.trackAudioId, trackAudioId)
            )
          )
          .limit(1)
      : sharelink.entityType === "track"
        ? await db
            .select({ id: trackAudios.id })
            .from(trackAudios)
            .where(
              and(
                eq(trackAudios.id, trackAudioId),
                eq(trackAudios.trackId, sharelink.entityId),
                eq(trackAudios.isPrimary, true)
              )
            )
            .limit(1)
        : await db
            .select({ id: trackAudios.id })
            .from(trackAudios)
            .innerJoin(
              collectionTracks,
              eq(collectionTracks.trackId, trackAudios.trackId)
            )
            .where(
              and(
                eq(collectionTracks.collectionId, sharelink.entityId),
                eq(trackAudios.id, trackAudioId),
                eq(trackAudios.isPrimary, true)
              )
            )
            .limit(1);

  if (!row) {
    throw new HTTPException(404, { message: NOT_IN_SHARE_MESSAGE });
  }
}

/**
 * Everything a share plays, in its order, to be downloaded together. Refused
 * like a single download when the link does not allow them.
 */
export async function resolveSharelinkDownloads(
  token: string,
  visitor: ShareVisitor = {}
) {
  const sharelink = await getSharelinkRow(token, visitor);
  assertDownloads(sharelink);
  const { title, tracks: trackList } = await readableSharelink(sharelink);
  return {
    title: title ?? "Shared audio",
    files: trackList.flatMap(({ title: name, position, trackAudio }) =>
      trackAudio.assetPath
        ? [
            {
              title: name ?? "Untitled",
              position: position ?? null,
              assetPath: trackAudio.assetPath,
              fileName: trackAudio.name ?? "",
            },
          ]
        : []
    ),
  };
}

export function assertDownloads(sharelink: Sharelink) {
  if (!sharelink.isDownloadsEnabled) {
    throw new HTTPException(403, {
      message: "Downloads are not enabled for this share",
    });
  }
}

async function resolveSharelinkMembership(
  token: string,
  trackAudioId: number,
  visitor: ShareVisitor
): Promise<Sharelink> {
  const sharelink = await getSharelinkRow(token, visitor);
  await assertSharelinkContainsTrackAudio(sharelink, trackAudioId);
  return sharelink;
}

/**
 * Every track audio that could be named in a snapshot override: any version
 * of the track (a track share) or of any track in the collection (a
 * collection share) — not just the primary, since overriding to a specific
 * non-primary version is the entire point of naming one explicitly.
 */
async function eligibleTrackAudios(
  entityType: SharelinkEntity,
  entityId: number
) {
  return db
    .select({
      trackAudioId: trackAudios.id,
      trackId: tracks.id,
      title: tracks.title,
      artists: tracks.artists,
      version: trackAudios.version,
      isPrimary: trackAudios.isPrimary,
      fileName: assets.name,
      teamComments: sql<number>`(select count(*)::int from ${comments}
        where ${comments.targetType} = 'track_audio'
          and ${comments.targetId} = ${trackAudios.id}
          and ${comments.sharelinkId} is null
          and not ${comments.fromGuest})`,
      position:
        entityType === "collection"
          ? sql<number | null>`(select ${collectionTracks.trackNumber}
              from ${collectionTracks}
              where ${collectionTracks.collectionId} = ${entityId}
                and ${collectionTracks.trackId} = ${tracks.id})`
          : sql<number | null>`null`,
    })
    .from(trackAudios)
    .innerJoin(tracks, eq(trackAudios.trackId, tracks.id))
    .leftJoin(assets, eq(trackAudios.assetId, assets.id))
    .where(
      entityType === "track"
        ? eq(tracks.id, entityId)
        : inArray(
            tracks.id,
            db
              .select({ id: collectionTracks.trackId })
              .from(collectionTracks)
              .where(eq(collectionTracks.collectionId, entityId))
          )
    );
}

export const shareOptionsSchema = z.object({
  /** Whose music a guest is told it is. */
  by: z.string(),
  /** Every track with a version to share; one with no audio is left out. */
  tracks: z.array(
    z.object({
      id: z.number(),
      title: z.string().nullable(),
      position: z.number().nullable(),
      audios: z.array(
        z.object({
          id: z.number(),
          version: z.number(),
          isPrimary: z.boolean(),
          fileName: z.string().nullable(),
          /** Comments on it that were not written through a share link. */
          teamComments: z.number().int(),
        })
      ),
    })
  ),
});

export type ShareOptions = z.infer<typeof shareOptionsSchema>;

/**
 * What a new link can say and play: whose music guests will read it as, and
 * every track the entity covers, in the order it plays, each carrying all of
 * its versions. A picker needs the versions the create and convert routes will
 * accept, and nothing else lists them — the collection's own audio route serves
 * primaries only.
 */
export async function getShareOptions(
  entityType: SharelinkEntity,
  entityId: number,
  actorId: string
): Promise<ShareOptions> {
  await assertMayManage(entityType, entityId, actorId);

  const byTrack = new Map<number, ShareOptions["tracks"][number]>();
  const rows = await eligibleTrackAudios(entityType, entityId);

  for (const row of rows) {
    let track = byTrack.get(row.trackId);
    if (!track) {
      track = {
        id: row.trackId,
        title: row.title,
        position: row.position,
        audios: [],
      };
      byTrack.set(row.trackId, track);
    }
    track.audios.push({
      id: row.trackAudioId,
      version: row.version,
      isPrimary: row.isPrimary,
      fileName: row.fileName,
      teamComments: row.teamComments,
    });
  }

  for (const track of byTrack.values()) {
    track.audios.sort((a, b) => b.version - a.version);
  }

  // An unnumbered track sits after the numbered ones rather than at the front,
  // which is where a null would otherwise sort.
  return {
    by: await shareByline(entityType, entityId, rows),
    tracks: [...byTrack.values()].sort(
      (a, b) =>
        (a.position ?? Number.MAX_SAFE_INTEGER) -
          (b.position ?? Number.MAX_SAFE_INTEGER) || a.id - b.id
    ),
  };
}

/**
 * What a guest sees one frozen track called. A name given for that track wins;
 * failing that, a track share takes the share's own title, since it holds a
 * single track and the two name the same thing — leaving the real one in place
 * would show it beside a title chosen to replace it. Only a collection share
 * falls through to the track's own name.
 */
function snapshotTrackTitle(
  sharelink: Sharelink,
  overrides: SnapshotOverrides,
  chosen: z.infer<typeof snapshotTrackSchema>,
  eligibleRow: { title: string | null }
): string | null {
  return (
    chosen.title?.trim() ||
    (sharelink.entityType === "track" ? overrides.title.trim() : "") ||
    eligibleRow.title
  );
}

type TrackFace = { artists: string[]; image: string | null };

/**
 * The artists each track is credited to and the cover it resolves to right
 * now, by track id, the cover walking the same own -> collection -> project
 * chain the rest of the app uses.
 */
async function trackFaces(trackIds: number[]) {
  const ids = [...new Set(trackIds)];
  if (ids.length === 0) return new Map<number, TrackFace>();

  const rows = await db
    .select({
      id: tracks.id,
      artists: tracks.artists,
      image: sql<string | null>`${trackImagePathSql(
        tracks.image,
        tracks.id,
        tracks.projectId
      )}`,
    })
    .from(tracks)
    .where(inArray(tracks.id, ids));

  return new Map(rows.map(({ id, ...face }) => [id, face]));
}

/**
 * Runs a snapshot write as one transaction. A pin of a version a duplicate
 * removal is deleting waits for that removal and then fails on the deleted
 * row; the whole transaction is run again, once, and reads the committed
 * state, so it answers what the request would have had the removal gone
 * first. A second removal beating the rerun too is answered as a conflict.
 */
async function inSnapshotTransaction<T>(
  write: (tx: Tx) => Promise<T>
): Promise<T> {
  try {
    return await db.transaction(write);
  } catch (error) {
    if (!isForeignKeyViolation(error)) throw error;
  }
  try {
    return await db.transaction(write);
  } catch (error) {
    if (!isForeignKeyViolation(error)) throw error;
    throw new HTTPException(409, {
      message:
        "The share's tracks changed while it was being saved. Try again.",
    });
  }
}

async function liveSnapshotTracks(
  entityType: SharelinkEntity,
  entityId: number
): Promise<
  {
    trackAudioId: number;
    trackId: number;
    title: string | null;
    position: number | null;
  }[]
> {
  if (entityType === "collection") {
    return db
      .select({
        trackAudioId: trackAudios.id,
        trackId: tracks.id,
        title: tracks.title,
        position: collectionTracks.trackNumber,
      })
      .from(collectionTracks)
      .innerJoin(tracks, eq(tracks.id, collectionTracks.trackId))
      .innerJoin(
        trackAudios,
        and(eq(trackAudios.trackId, tracks.id), eq(trackAudios.isPrimary, true))
      )
      .where(eq(collectionTracks.collectionId, entityId))
      .orderBy(sql`${collectionTracks.trackNumber} NULLS LAST`, tracks.id);
  }

  const [row] = await db
    .select({
      trackAudioId: trackAudios.id,
      trackId: tracks.id,
      title: tracks.title,
    })
    .from(tracks)
    .innerJoin(
      trackAudios,
      and(eq(trackAudios.trackId, tracks.id), eq(trackAudios.isPrimary, true))
    )
    .where(eq(tracks.id, entityId));
  if (!row) throw new HTTPException(404);

  return [{ ...row, position: null }];
}

/**
 * Writes (or rewrites) the frozen track list a snapshot link serves. The
 * title, the artists, the running order and the cover are all copied in here rather than
 * resolved when a guest reads: a snapshot is a promise that what was shared
 * is what stays shared, so no later edit to the track can reach whoever holds
 * the link. The reads that choose the rows run outside `tx`; the writes are
 * the caller's transaction, so a link never commits with half a snapshot.
 */
async function writeSnapshot(
  tx: Tx,
  sharelink: Sharelink,
  overrides?: SnapshotOverrides
) {
  let rows: {
    trackAudioId: number;
    trackId: number;
    title: string | null;
    position: number;
  }[];

  if (overrides) {
    const eligible = new Map(
      (await eligibleTrackAudios(sharelink.entityType, sharelink.entityId)).map(
        (row) => [row.trackAudioId, row]
      )
    );

    rows = overrides.trackAudios.map((chosen, position) => {
      const eligibleRow = eligible.get(chosen.id);
      if (!eligibleRow) {
        throw new HTTPException(400, {
          message: `Version ${chosen.id} is not part of this ${sharelink.entityType}`,
        });
      }
      return {
        trackAudioId: chosen.id,
        trackId: eligibleRow.trackId,
        title: snapshotTrackTitle(sharelink, overrides, chosen, eligibleRow),
        position,
      };
    });
  } else {
    const liveTracks = await liveSnapshotTracks(
      sharelink.entityType,
      sharelink.entityId
    );
    rows = liveTracks.map((t, position) => ({
      trackAudioId: t.trackAudioId,
      trackId: t.trackId,
      title: t.title,
      position: t.position ?? position,
    }));
  }

  if (rows.length === 0) {
    throw new HTTPException(400, {
      message: "No tracks to include in the snapshot",
    });
  }

  const faces = await trackFaces(rows.map((row) => row.trackId));

  // A blank title is "use the live one", not a blank heading on the share page.
  const title =
    overrides?.title ||
    (await liveEntityTitle(sharelink.entityType, sharelink.entityId));

  await tx
    .delete(sharelinkSnapshotTrackAudios)
    .where(eq(sharelinkSnapshotTrackAudios.sharelinkId, sharelink.id));

  // Ascending `trackAudioId` is the lock order of the pins (db.md, "Lock
  // order"); `position` carries the running order a guest sees.
  const seenAudioIds = new Set<number>();
  for (const row of rows) {
    if (seenAudioIds.has(row.trackAudioId)) {
      throw new HTTPException(409, {
        message: `Duplicate version ${row.trackAudioId} in snapshot`,
      });
    }
    seenAudioIds.add(row.trackAudioId);
  }
  const pins = rows
    .toSorted((a, b) => a.trackAudioId - b.trackAudioId)
    .map((row) => ({
      trackAudioId: row.trackAudioId,
      sharelinkId: sharelink.id,
      title: row.title,
      image: faces.get(row.trackId)?.image ?? null,
      artists: faces.get(row.trackId)?.artists ?? null,
      position: row.position,
    }));
  try {
    await tx.insert(sharelinkSnapshotTrackAudios).values(pins);
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new HTTPException(409, {
        message: "Duplicate version in snapshot",
      });
    }
    throw error;
  }

  await tx
    .update(sharelinks)
    .set({ snapshotTitle: title ?? null })
    .where(eq(sharelinks.id, sharelink.id));
}

/** One version a snapshot freezes, and what a guest should see it called. */
const snapshotTrackSchema = z.object({
  id: z.number().int().positive(),
  title: z.string().optional(),
});

const snapshotOverridesSchema = z.object({
  title: z.string(),
  trackAudios: z.array(snapshotTrackSchema),
});

type SnapshotOverrides = z.infer<typeof snapshotOverridesSchema>;

/** Long enough that the attempts the unlock route allows never get anywhere. */
const sharePasswordSchema = z.string().min(6).max(128);

const shareLabelSchema = z.string().trim().max(200);

export const newShareRequestSchema = z.object({
  entityType: z.enum(SHARELINK_ENTITIES),
  entityId: z.number().int().positive(),
  expiresAt: z.coerce.date().optional(),
  description: z.string().optional(),
  label: shareLabelSchema.optional(),
  password: sharePasswordSchema.optional(),
  privateComments: z.boolean().optional(),
  showTeamComments: z.boolean().optional(),
  downloadsEnabled: z.boolean().optional(),
  snapshotOverrides: snapshotOverridesSchema.optional(),
});

export type NewShareRequest = z.infer<typeof newShareRequestSchema>;

function assertFutureExpiry(expiresAt: Date) {
  if (expiresAt.getTime() <= Date.now()) {
    throw new HTTPException(400, {
      message: "Choose an expiry date that hasn't passed",
    });
  }
}

export async function createSharelink(
  shareType: Sharelink["shareType"],
  input: NewShareRequest,
  actorId: string
) {
  if (shareType === "connected" && input.snapshotOverrides) {
    throw new HTTPException(400, {
      message: "snapshotOverrides is only accepted for a snapshot share",
    });
  }

  const projectId = await assertMayManage(
    input.entityType,
    input.entityId,
    actorId
  );
  if (input.expiresAt) assertFutureExpiry(input.expiresAt);
  // What the request leaves out, the project's sharing defaults fill; a link
  // the project lets live forever takes the column's far-future expiry.
  const { sharing } = await projectPolicy(projectId);
  const expiresAt =
    input.expiresAt ??
    (sharing.shareExpiresDays == null
      ? undefined
      : new Date(Date.now() + sharing.shareExpiresDays * DAY_MS));

  const token = randomBytes(9).toString("base64url");
  const passwordHash =
    input.password === undefined
      ? undefined
      : await hashSharePassword(input.password);
  const id = await inSnapshotTransaction(async (tx) => {
    const [sharelink] = await tx
      .insert(sharelinks)
      .values({
        token,
        entityType: input.entityType,
        entityId: input.entityId,
        shareType,
        ...(expiresAt && { expiresAt }),
        createdBy: actorId,
        description: input.description,
        label: input.label || null,
        passwordHash,
        showTeamComments: input.showTeamComments,
        isCommentsPrivate:
          input.privateComments ?? sharing.shareCommentPrivacy === "private",
        isDownloadsEnabled: input.downloadsEnabled ?? sharing.shareDownloads,
      })
      .returning();
    if (!sharelink) {
      throw new HTTPException(500, { message: "Failed to create share link" });
    }

    if (shareType === "snapshot") {
      await writeSnapshot(tx, sharelink, input.snapshotOverrides);
    }
    return sharelink.id;
  });

  return managedSharelink(id);
}

export const editSharelinkSchema = z.object({
  title: z.string().nullable().optional(),
  description: z.string().nullable().optional(),
  label: shareLabelSchema.nullable().optional(),
  /** A new password, or null to stop asking for one. Left out, it stays. */
  password: sharePasswordSchema.nullable().optional(),
  expiresAt: z.coerce.date().optional(),
  privateComments: z.boolean().optional(),
  showTeamComments: z.boolean().optional(),
  downloadsEnabled: z.boolean().optional(),
  /** False turns the link off, true turns it back on. */
  enabled: z.boolean().optional(),
});

export async function updateSharelink(
  token: string,
  actorId: string,
  patch: z.infer<typeof editSharelinkSchema>
) {
  const sharelink = await findSharelinkRow(token);
  await assertMayManageSharelink(sharelink, actorId);
  if (
    patch.expiresAt &&
    patch.expiresAt.getTime() !== sharelink.expiresAt.getTime()
  ) {
    assertFutureExpiry(patch.expiresAt);
  }
  const passwordHash =
    typeof patch.password === "string"
      ? await hashSharePassword(patch.password)
      : patch.password;

  await db
    .update(sharelinks)
    .set({
      ...(patch.title !== undefined && { snapshotTitle: patch.title }),
      ...(patch.description !== undefined && {
        description: patch.description,
      }),
      ...(patch.label !== undefined && { label: patch.label || null }),
      ...(passwordHash !== undefined && { passwordHash }),
      ...(patch.showTeamComments !== undefined && {
        showTeamComments: patch.showTeamComments,
      }),
      ...(patch.enabled !== undefined && {
        revokedAt: patch.enabled ? null : (sharelink.revokedAt ?? new Date()),
      }),
      ...(patch.expiresAt !== undefined && { expiresAt: patch.expiresAt }),
      ...(patch.privateComments !== undefined && {
        isCommentsPrivate: patch.privateComments,
      }),
      ...(patch.downloadsEnabled !== undefined && {
        isDownloadsEnabled: patch.downloadsEnabled,
      }),
    })
    .where(eq(sharelinks.id, sharelink.id));

  return managedSharelink(sharelink.id);
}

export const updateSharelinkTracksSchema = z.object({
  title: z.string().optional(),
  trackAudios: z.array(snapshotTrackSchema).min(1),
});

/** Refreshes a snapshot's frozen track list and titles from the live entity. */
export async function updateSharelinkTracks(
  token: string,
  actorId: string,
  body: z.infer<typeof updateSharelinkTracksSchema>
) {
  const sharelink = await findSharelinkRow(token);
  await assertMayManageSharelink(sharelink, actorId);
  if (sharelink.shareType !== "snapshot") {
    throw new HTTPException(400, {
      message: "Only a snapshot share has a track list to update",
    });
  }

  await inSnapshotTransaction((tx) =>
    writeSnapshot(tx, sharelink, {
      title: body.title ?? sharelink.snapshotTitle ?? "",
      trackAudios: body.trackAudios,
    })
  );

  return managedSharelink(sharelink.id);
}

export const convertSharelinkSchema = z.object({
  shareType: z.enum(SHARELINK_TYPES),
  snapshotOverrides: snapshotOverridesSchema.optional(),
});

/**
 * Snapshot -> connected just starts reading the live entity again. Connected
 * -> snapshot freezes it as of right now, the same way creating a fresh
 * snapshot link does.
 */
export async function convertSharelink(
  token: string,
  actorId: string,
  body: z.infer<typeof convertSharelinkSchema>
) {
  const sharelink = await findSharelinkRow(token);
  await assertMayManageSharelink(sharelink, actorId);

  if (body.shareType === sharelink.shareType) {
    return managedSharelink(sharelink.id);
  }

  await inSnapshotTransaction(async (tx) => {
    if (body.shareType === "snapshot") {
      await writeSnapshot(tx, sharelink, body.snapshotOverrides);
    } else {
      await tx
        .delete(sharelinkSnapshotTrackAudios)
        .where(eq(sharelinkSnapshotTrackAudios.sharelinkId, sharelink.id));
    }

    await tx
      .update(sharelinks)
      .set({ shareType: body.shareType })
      .where(eq(sharelinks.id, sharelink.id));
  });

  return managedSharelink(sharelink.id);
}

/**
 * Deletes a link for good: whoever holds it is told it was never valid, and it
 * cannot come back. The comments written through it stay with the team.
 */
export async function deleteSharelink(token: string, actorId: string) {
  const sharelink = await findSharelinkRow(token);
  await assertMayManageSharelink(sharelink, actorId);
  await db.delete(sharelinks).where(eq(sharelinks.id, sharelink.id));
}

/** What decides who a comment is shown to on a share page. */
type Attributed = Pick<Comment, "userId" | "sharelinkId" | "fromGuest">;

/**
 * Whether a comment by someone else may be read through the link. One written
 * through this link may, unless the link keeps its guests apart; one written
 * in the app may only when the sharer shows the team's comments; one written
 * through another link never may, nor may a guest's whose link was deleted.
 */
const isShown = (sharelink: Sharelink, comment: Attributed) =>
  comment.sharelinkId === null
    ? sharelink.showTeamComments && !comment.fromGuest
    : comment.sharelinkId === sharelink.id && !sharelink.isCommentsPrivate;

const isOwn = (comment: Pick<Comment, "userId">, userId: string | null) =>
  userId !== null && comment.userId === userId;

/** Who resolved a comment is the team's business until the team is shown. */
const withoutResolver = <T extends { resolver: unknown; resolvedBy: unknown }>(
  sharelink: Sharelink,
  comment: T
): T =>
  sharelink.showTeamComments
    ? comment
    : { ...comment, resolver: null, resolvedBy: null };

const HIDDEN_PARENT_MESSAGE = "Parent comment not found on this target";

/**
 * A comment and the top-level one it hangs under, as long as `userId` can see
 * it through the link; otherwise 404, the same as one that does not exist.
 */
async function visibleComment(
  sharelink: Sharelink,
  commentId: number,
  userId: string,
  notFoundMessage?: string
) {
  const read = async (id: number) => {
    const [row] = await db
      .select({
        userId: comments.userId,
        sharelinkId: comments.sharelinkId,
        fromGuest: comments.fromGuest,
        parentId: comments.parentId,
        targetType: comments.targetType,
        targetId: comments.targetId,
      })
      .from(comments)
      .where(eq(comments.id, id));
    if (!row) throw new HTTPException(404, { message: notFoundMessage });
    return row;
  };
  const comment = await read(commentId);
  if (isOwn(comment, userId)) return comment;

  const root =
    comment.parentId === null ? comment : await read(comment.parentId);
  const visible =
    isOwn(root, userId) ||
    (isShown(sharelink, root) && isShown(sharelink, comment));
  if (!visible) throw new HTTPException(404, { message: notFoundMessage });
  return comment;
}

export const newShareCommentSchema = z.object({
  trackAudioId: z.number().int().positive(),
  content: z.string().min(1),
  positionMs: z.number().int().nonnegative().optional(),
  parentId: z.number().int().positive().optional(),
});

export const editShareCommentSchema = z.object({
  content: z.string().min(1),
});

/**
 * Guest comments go through the same `comments` table and query layer as
 * every other timestamped audio comment — a track audio is already a comment
 * target (`COMMENT_TARGETS.track_audio`) — so they show up in the project's
 * normal comment feed for free. The only thing a share adds is the gate: the
 * token grants access to one track audio instead of project membership, and
 * the project has to take comments through its share links at all. A project
 * that does not refuses a new one with 403; the comments already there stay
 * readable, and their authors can still edit and delete them.
 */
export async function createShareComment(
  token: string,
  userId: string,
  body: z.infer<typeof newShareCommentSchema>,
  unlock?: string
) {
  const sharelink = await resolveSharelinkMembership(token, body.trackAudioId, {
    userId,
    unlock,
  });
  const projectId = await COMMENT_TARGETS.track_audio.projectIdFor(
    body.trackAudioId
  );
  if (projectId == null) throw new HTTPException(404);
  if (!(await projectPolicy(projectId)).sharing.guestComments) {
    throw new HTTPException(403, {
      message: "This project does not take comments through its share links",
    });
  }

  const fromGuest = !(await isMemberAtLeast(userId, projectId, "viewer"));

  // A guest replies only to what the link shows them; the team may answer
  // anything on the version.
  if (body.parentId != null && fromGuest) {
    await visibleComment(
      sharelink,
      body.parentId,
      userId,
      HIDDEN_PARENT_MESSAGE
    );
  }

  const comment = await createComment(
    {
      targetType: "track_audio",
      targetId: body.trackAudioId,
      content: body.content,
      positionMs: body.positionMs ?? null,
      parentId: body.parentId ?? null,
      fromGuest,
      sharelinkId: sharelink.id,
    },
    { userId, role: null },
    projectId
  );
  return withoutResolver(sharelink, comment);
}

/**
 * The gate on editing or deleting through a share: the token is validated
 * before looking up the comment so revoked/expired links answer uniformly 410
 * without revealing comment existence, and the comment has to be one the
 * reader can see, on a track audio this token grants. Authorship is enforced
 * by the comment queries.
 */
async function assertShareComment(
  token: string,
  commentId: number,
  visitor: { userId: string; unlock?: string }
): Promise<Sharelink> {
  const sharelink = await getSharelinkRow(token, visitor);
  const comment = await visibleComment(sharelink, commentId, visitor.userId);
  if (comment.targetType !== "track_audio") throw new HTTPException(404);
  await assertSharelinkContainsTrackAudio(sharelink, comment.targetId);
  return sharelink;
}

export async function updateShareComment(
  token: string,
  userId: string,
  commentId: number,
  body: z.infer<typeof editShareCommentSchema>,
  unlock?: string
) {
  const sharelink = await assertShareComment(token, commentId, {
    userId,
    unlock,
  });
  return withoutResolver(
    sharelink,
    await updateComment(
      commentId,
      { content: body.content },
      { userId, role: null }
    )
  );
}

export async function deleteShareComment(
  token: string,
  userId: string,
  commentId: number,
  unlock?: string
) {
  await assertShareComment(token, commentId, { userId, unlock });
  return deleteComment(commentId, userId);
}

/**
 * The thread as the link shows it (`isShown`), to the team as to anyone else,
 * so a sharer opening their own link sees what they sent. A reader's own
 * thread comes with every reply, so an answer from the team reaches the person
 * who asked; in anyone else's, a reply the link hides is left out. A reader's
 * own reply under a comment they can no longer see stands on its own.
 */
export async function getShareComments(
  token: string,
  trackAudioId: number,
  requesterId: string | null,
  unlock?: string
) {
  const sharelink = await resolveSharelinkMembership(token, trackAudioId, {
    userId: requesterId,
    unlock,
  });
  const [thread, sources] = await Promise.all([
    getCommentsForTarget("track_audio", trackAudioId, {
      userId: requesterId,
      role: null,
    }),
    db
      .select({ id: comments.id, sharelinkId: comments.sharelinkId })
      .from(comments)
      .where(
        and(
          eq(comments.targetType, "track_audio"),
          eq(comments.targetId, trackAudioId)
        )
      ),
  ]);
  const linkOf = new Map(sources.map((row) => [row.id, row.sharelinkId]));
  type Read = Omit<(typeof thread)[number], "replies">;
  const own = (comment: Read) => isOwn(comment, requesterId);
  const shownToAll = (comment: Read) => {
    // One written between the two reads waits for the next.
    const sharelinkId = linkOf.get(comment.id);
    return (
      sharelinkId !== undefined &&
      isShown(sharelink, { ...comment, sharelinkId })
    );
  };
  const shown = (comment: Read) => own(comment) || shownToAll(comment);

  return thread
    .flatMap((root) => {
      if (own(root)) return [root];
      if (shownToAll(root)) {
        return [{ ...root, replies: root.replies.filter(shown) }];
      }
      return root.replies
        .filter(own)
        .map((reply) => ({ ...reply, replies: [] as typeof root.replies }));
    })
    .map((root) => ({
      ...withoutResolver(sharelink, root),
      replies: root.replies.map((reply) => withoutResolver(sharelink, reply)),
    }));
}
