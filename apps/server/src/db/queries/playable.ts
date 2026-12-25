import { ilike, or, sql, type SQL, type SQLWrapper } from "drizzle-orm";
import { AUDIO_EXTENSIONS } from "@workspace/settings/groups/instance-limits";
import { assets } from "../schema/assets.js";
import { trackAttachments } from "../schema/attachments.js";
import { collectionTracks } from "../schema/collections.js";
import { trackAudios } from "../schema/tracks.js";

/** `isAudioName` as a predicate on a joined `assets` row. */
const assetIsAudio = or(
  ...AUDIO_EXTENSIONS.map((ext) => ilike(assets.name, `%${ext}`))
);

/**
 * Whether pressing play on the track `trackId` can find anything: a version,
 * or the audio attachment that stands in for a track with none.
 */
export const trackHasPlayableAudio = (trackId: SQLWrapper): SQL<boolean> =>
  sql<boolean>`(exists (select 1 from ${trackAudios} where ${trackAudios.trackId} = ${trackId}) or exists (select 1 from ${trackAttachments} join ${assets} on ${assets.id} = ${trackAttachments.assetId} where ${trackAttachments.trackId} = ${trackId} and (${assetIsAudio})))`;

/** Whether the collection `collectionId` has a track with a version, which is all it plays. */
export const collectionHasPlayableAudio = (
  collectionId: SQLWrapper
): SQL<boolean> =>
  sql<boolean>`exists (select 1 from ${collectionTracks} join ${trackAudios} on ${trackAudios.trackId} = ${collectionTracks.trackId} where ${collectionTracks.collectionId} = ${collectionId})`;
