import { and, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import {
  afterLinking,
  getTrackAudios,
  linkTrackAudiosResultSchema,
  linkTrackAudiosWithin,
} from "../../db/queries/track-audios.js";
import { db } from "../../db/index.js";
import { assets } from "../../db/schema/assets.js";
import { saves } from "../../db/schema/saves.js";
import { sessions } from "../../db/schema/sessions.js";
import { trackAudios } from "../../db/schema/tracks.js";
import { ApiError } from "../../lib/http.js";
import { isAudioName } from "../../lib/media.js";
import { bulkAttachToSessions } from "./queries.js";

/** What `acceptRender` returns, and what `POST /sessions/:id/renders` sends back. */
export const renderAcceptedSchema = linkTrackAudiosResultSchema.extend({
  trackId: z.number(),
  attached: z.literal(true),
});

/**
 * Accepts a render of a session: attaches its audio file to the session, links
 * it as a version of the session's track, and records the save it was bounced
 * from (null when none). Accepting the same render again converges on the same
 * rows, and the bounce is set to what the latest accept sent.
 */
export async function acceptRender(
  sessionId: number,
  assetId: number,
  bouncedFromSaveId: number | null,
  userId: string | null
): Promise<z.infer<typeof renderAcceptedSchema>> {
  const { trackId, inserted } = await db.transaction(async (tx) => {
    // Lock the session row inside the transaction so a concurrent track
    // reassignment cannot redirect the render onto a stale track.
    const [session] = await tx
      .select({
        id: sessions.id,
        projectId: sessions.projectId,
        trackId: sessions.trackId,
      })
      .from(sessions)
      .where(eq(sessions.id, sessionId))
      .for("update");
    if (!session) {
      throw new HTTPException(404, { message: "Set not found" });
    }
    if (session.trackId === null) {
      throw new ApiError(409, {
        code: "session_has_no_track",
        message: "The set has no track to add a version to",
      });
    }

    const [asset] = await tx
      .select({ id: assets.id, name: assets.name, projectId: assets.projectId })
      .from(assets)
      .where(eq(assets.id, assetId));
    if (!asset || asset.projectId !== session.projectId) {
      throw new HTTPException(404, { message: "Asset not found" });
    }
    if (!isAudioName(asset.name)) {
      throw new ApiError(400, {
        code: "not_audio",
        message: "A bounce must be an audio file",
      });
    }

    if (bouncedFromSaveId !== null) {
      const [save] = await tx
        .select({ sessionId: saves.sessionId })
        .from(saves)
        .where(eq(saves.id, bouncedFromSaveId));
      if (!save || save.sessionId !== sessionId) {
        throw new ApiError(400, {
          code: "save_not_in_session",
          message: "The bounced save is not a save of this set",
        });
      }
    }

    const resolvedTrackId = session.trackId;
    await bulkAttachToSessions([{ sessionId, assetId }], tx);
    const rows = await linkTrackAudiosWithin(tx, resolvedTrackId, [assetId]);
    await tx
      .update(trackAudios)
      .set({ bouncedFromSaveId })
      .where(
        and(
          eq(trackAudios.trackId, resolvedTrackId),
          eq(trackAudios.assetId, assetId)
        )
      );
    return { trackId: resolvedTrackId, inserted: rows };
  });

  const analysisJobIds = await afterLinking(trackId, inserted, userId);

  return {
    analysisJobIds,
    audios: await getTrackAudios(trackId),
    trackId,
    attached: true,
  };
}
