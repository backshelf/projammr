/**
 * The play queue a track listing makes: one audio per track, in the order the
 * listing shows them, so Play on a row carries on down the list.
 */

import { VERSIONS_TO_PLAY } from "@workspace/settings/groups/playback";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { db } from "../../db/index.js";
import {
  getPlayableAudios,
  playableAudioSchema,
} from "../../db/queries/track-audios.js";
import { tracks } from "../../db/schema/tracks.js";
import { positiveInt4 } from "../../lib/http.js";
import { getTrackListIds, trackQuerySchema } from "./queries.js";

/** The most tracks one read queues. */
export const MAX_PLAYABLE = 500;

/** Of those, how many before the track it starts at, for Previous to reach. */
const BEFORE_START = 100;

/** Comma-separated ids, `1,2,3`. */
const idList = z
  .string()
  .transform((raw) => raw.split(",").map(Number))
  .pipe(z.array(positiveInt4).max(MAX_PLAYABLE));

export const playableTracksQuerySchema = trackQuerySchema.extend({
  version: z.enum(VERSIONS_TO_PLAY).default("primary"),
  ids: idList.optional(),
  from: z.coerce.number().pipe(positiveInt4).optional(),
});

export const playableTracksSchema = z.object({
  audios: z.array(playableAudioSchema),
  start: z
    .number()
    .int()
    .describe(
      "Where in `audios` to start: `from`, or the first track after it with audio"
    ),
});

export type PlayableTracks = z.infer<typeof playableTracksSchema>;

export const playableVersionsQuerySchema = z.object({ ids: idList });

export const playableVersionsSchema = z.array(playableAudioSchema);

/** The project's own among `ids`, in the order given, each once. */
async function ownTrackIds(projectId: number, ids: number[]) {
  const rows = await db
    .select({ id: tracks.id })
    .from(tracks)
    .where(and(eq(tracks.projectId, projectId), inArray(tracks.id, ids)));
  const own = new Set(rows.map((row) => row.id));
  return [...new Set(ids)].filter((id) => own.has(id));
}

export async function getPlayableTracks(
  projectId: number,
  { version, ids, from, ...query }: z.infer<typeof playableTracksQuerySchema>
): Promise<PlayableTracks> {
  const listed = ids
    ? await ownTrackIds(projectId, ids)
    : await getTrackListIds(projectId, query);
  const at = from === undefined ? 0 : Math.max(0, listed.indexOf(from));
  const first = Math.max(
    0,
    Math.min(at - BEFORE_START, listed.length - MAX_PLAYABLE)
  );
  const window = listed.slice(first, first + MAX_PLAYABLE);
  const audios = await getPlayableAudios(window, version);
  const before = new Set(window.slice(0, at - first));
  return {
    audios,
    start: audios.filter((audio) => before.has(audio.trackId)).length,
  };
}
