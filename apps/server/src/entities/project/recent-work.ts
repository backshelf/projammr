import { and, desc, eq, isNotNull, isNull, or } from "drizzle-orm";
import { z } from "zod";
import { db } from "../../db/index.js";
import { artworkForTracks, artworkSchema } from "../../db/queries/artwork.js";
import { trackHasPlayableAudio } from "../../db/queries/playable.js";
import { trackLastWorkAt } from "../../db/queries/saves.js";
import { saves } from "../../db/schema/saves.js";
import { sessions } from "../../db/schema/sessions.js";
import { statusSchema } from "../../db/schema/statuses.js";
import { tracks } from "../../db/schema/tracks.js";

const setSaveSchema = z.object({
  sessionId: z.number(),
  sessionName: z.string(),
  savedAt: z.date(),
});

/** Something to carry on with: a track, or a set not yet on one. */
export const recentWorkSchema = z.object({
  kind: z.enum(["track", "session"]),
  id: z.number(),
  title: z.string(),
  /** The first collection a track is in. */
  collection: z.string().nullable(),
  artwork: artworkSchema.nullable(),
  status: statusSchema
    .pick({ name: true, colourHex: true, percentage: true })
    .nullable(),
  /** Its last save or its last audio version, whichever is newer. */
  workedAt: z.date(),
  /** The set saved last, null for a track with no saves. */
  lastSave: setSaveSchema.nullable(),
  /** Whether a track has a version or an audio attachment to play. */
  hasPlayableAudio: z.boolean(),
});
export type RecentWork = z.infer<typeof recentWorkSchema>;

const saveColumns = {
  sessionId: sessions.id,
  sessionName: sessions.name,
  savedAt: saves.fileUpdatedAt,
};

/** The project's newest save on anything live, and the set it was made in. */
export async function getLastSave(
  projectId: number
): Promise<z.infer<typeof setSaveSchema> | null> {
  const [save] = await db
    .select(saveColumns)
    .from(saves)
    .innerJoin(sessions, eq(sessions.id, saves.sessionId))
    .leftJoin(tracks, eq(tracks.id, sessions.trackId))
    .where(
      and(
        eq(saves.projectId, projectId),
        or(isNull(sessions.trackId), isNull(tracks.archivedAt))
      )
    )
    .orderBy(desc(saves.fileUpdatedAt), desc(saves.id))
    .limit(1);
  return save ?? null;
}

/**
 * The live tracks and unassigned sets worked on last, newest first. Work is a
 * save or an audio version: an edit to a title or a status is not somewhere to
 * pick up from, and a project nobody has worked on yet has nothing here.
 */
export async function getRecentWork(
  projectId: number,
  limit: number
): Promise<RecentWork[]> {
  const [trackRows, setRows] = await Promise.all([
    db
      .select({ id: tracks.id, workedAt: trackLastWorkAt })
      .from(tracks)
      .where(
        and(
          eq(tracks.projectId, projectId),
          isNull(tracks.archivedAt),
          isNotNull(trackLastWorkAt)
        )
      )
      .orderBy(desc(trackLastWorkAt), desc(tracks.id))
      .limit(limit),
    db
      .selectDistinctOn([sessions.id], saveColumns)
      .from(sessions)
      .innerJoin(saves, eq(saves.sessionId, sessions.id))
      .where(
        and(
          eq(sessions.projectId, projectId),
          isNull(sessions.trackId),
          isNull(sessions.inboxDismissedAt)
        )
      )
      .orderBy(sessions.id, desc(saves.fileUpdatedAt)),
  ]);

  const newest = [
    ...trackRows.map((row) => ({
      kind: "track" as const,
      id: row.id,
      workedAt: row.workedAt!,
    })),
    ...setRows.map((save) => ({
      kind: "session" as const,
      id: save.sessionId,
      workedAt: save.savedAt,
      save,
    })),
  ]
    .sort((a, b) => b.workedAt.getTime() - a.workedAt.getTime() || b.id - a.id)
    .slice(0, limit);

  const trackIds = newest.flatMap((item) =>
    item.kind === "track" ? [item.id] : []
  );
  if (trackIds.length === 0) return newest.flatMap(setToContinue);

  const [details, lastSaves] = await Promise.all([
    db.query.tracks.findMany({
      where: { id: { in: trackIds } },
      columns: { id: true, title: true, image: true, projectId: true },
      with: {
        status: { columns: { name: true, colourHex: true, percentage: true } },
        collections: {
          columns: { id: true, title: true, image: true, archivedAt: true },
        },
      },
      extras: { hasPlayableAudio: (t) => trackHasPlayableAudio(t.id) },
    }),
    Promise.all(trackIds.map(lastSaveOfTrack)),
  ]);
  const artwork = await artworkForTracks(details);
  const byId = new Map(
    details.map((track, i) => [track.id, { track, artwork: artwork[i] }])
  );
  const saveOf = new Map(trackIds.map((id, i) => [id, lastSaves[i] ?? null]));

  return newest.flatMap((item): RecentWork[] => {
    if (item.kind === "session") return setToContinue(item);
    const found = byId.get(item.id);
    if (!found) return [];
    const { track } = found;
    const collections = track.collections
      .filter((collection) => collection.archivedAt === null)
      .sort((a, b) => a.id - b.id);
    return [
      {
        kind: "track",
        id: track.id,
        title: track.title,
        collection: collections[0]?.title ?? null,
        artwork: found.artwork ?? null,
        status: track.status ?? null,
        workedAt: item.workedAt,
        lastSave: saveOf.get(track.id) ?? null,
        hasPlayableAudio: track.hasPlayableAudio,
      },
    ];
  });
}

async function lastSaveOfTrack(trackId: number) {
  const [save] = await db
    .select(saveColumns)
    .from(saves)
    .innerJoin(sessions, eq(sessions.id, saves.sessionId))
    .where(eq(sessions.trackId, trackId))
    .orderBy(desc(saves.fileUpdatedAt), desc(saves.id))
    .limit(1);
  return save;
}

function setToContinue(item: {
  kind: "track" | "session";
  id: number;
  workedAt: Date;
  save?: z.infer<typeof setSaveSchema>;
}): RecentWork[] {
  if (item.kind === "track" || !item.save) return [];
  return [
    {
      kind: "session",
      id: item.id,
      title: item.save.sessionName,
      collection: null,
      artwork: null,
      status: null,
      workedAt: item.workedAt,
      lastSave: item.save,
      hasPlayableAudio: false,
    },
  ];
}
