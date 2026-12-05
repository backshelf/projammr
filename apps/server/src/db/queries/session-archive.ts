import { type SQL, sql } from "drizzle-orm";
import { sessions } from "../schema/sessions.js";
import { tracks } from "../schema/tracks.js";

/**
 * Whether a session's parent track is archived. Shared by session listings and
 * cross-entity search so both evaluate archived session visibility identically.
 */
export const sessionArchived: SQL<boolean> = sql<boolean>`exists (select 1 from ${tracks} where ${tracks.id} = ${sessions.trackId} and ${tracks.archivedAt} is not null)`;
