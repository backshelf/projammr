import { and, eq, sql } from "drizzle-orm";
import { HOUR_MS } from "../../lib/duration.js";
import { db } from "../index.js";
import { projectVisits } from "../schema/project-visits.js";
import { requireMembership } from "./authorization.js";

/**
 * How long a member stays away before opening the home again is another visit.
 * Shorter than that, a refresh, a second tab or coming back from a track is the
 * same visit, and what was new stays new.
 */
export const VISIT_GAP_MS = 4 * HOUR_MS;

/**
 * What the home counts as new from, for one member at `now`: the end of their
 * previous visit, or null while they are on their first. Reading it moves
 * nothing; only {@link recordVisit} does.
 */
export async function lastVisitEnd(
  userId: string,
  projectId: number,
  now: Date
): Promise<Date | null> {
  const [visit] = await db
    .select({ sinceAt: projectVisits.sinceAt, seenAt: projectVisits.seenAt })
    .from(projectVisits)
    .where(
      and(
        eq(projectVisits.userId, userId),
        eq(projectVisits.projectId, projectId)
      )
    );
  if (!visit) return null;
  return now.getTime() - visit.seenAt.getTime() > VISIT_GAP_MS
    ? visit.seenAt
    : visit.sinceAt;
}

/**
 * Notes that the member has had a read of the home taken at `readAt` in front
 * of them. A read from after a gap opens a new visit, whose news starts where
 * the last one ended. The time is the read's rather than the call's, so
 * something that landed on a page left open is still new the next time, and a
 * read older than one already noted changes nothing.
 */
export async function recordVisit(
  userId: string,
  projectId: number,
  readAt: Date
): Promise<void> {
  await requireMembership(userId, projectId, "viewer");
  // A clock ahead of ours would hide whatever lands before it is caught up.
  const seenAt = new Date(Math.min(readAt.getTime(), Date.now()));
  const gapBefore = new Date(seenAt.getTime() - VISIT_GAP_MS);

  await db
    .insert(projectVisits)
    .values({ userId, projectId, seenAt })
    .onConflictDoUpdate({
      target: [projectVisits.userId, projectVisits.projectId],
      set: {
        sinceAt: sql`case when ${projectVisits.seenAt} < ${sql.param(gapBefore, projectVisits.seenAt)} then ${projectVisits.seenAt} else ${projectVisits.sinceAt} end`,
        seenAt: sql`excluded.seen_at`,
      },
      setWhere: sql`${projectVisits.seenAt} < excluded.seen_at`,
    });
}
