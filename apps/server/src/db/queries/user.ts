import { eq, getColumns, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "../index.js";
import { activity } from "../schema/activity.js";
import { rawMemberRoleEnum } from "../schema/enums.js";
import { members, projects, projectSchema } from "../schema/projects.js";
import { tracks } from "../schema/tracks.js";
import { unreadByProject } from "./feedback.js";

/** A project as `getProjectsForUser` answers it, with the home page's two extra figures. */
export const projectsForUserSchema = z.array(
  projectSchema.extend({
    /** The user's own role in the project. */
    role: z.enum(rawMemberRoleEnum),
    /** Live tracks only. */
    trackCount: z.number().int(),
    archivedTrackCount: z.number().int(),
    lastActivityAt: z.date().nullable(),
    /** Comments the user has not read. */
    unreadComments: z.number().int(),
  })
);

/**
 * Every project the user belongs to, with the home page's live/archived track
 * counts and last activity timestamp. Track counts aggregate in one grouped
 * subquery with `FILTER` rather than two separate correlated counts per row.
 */
export async function getProjectsForUser(userId: string) {
  const trackCounts = db
    .select({
      projectId: tracks.projectId,
      liveCount:
        sql<number>`count(*) filter (where ${tracks.archivedAt} is null)::int`.as(
          "live_count"
        ),
      archivedCount:
        sql<number>`count(*) filter (where ${tracks.archivedAt} is not null)::int`.as(
          "archived_count"
        ),
    })
    .from(tracks)
    .innerJoin(members, eq(tracks.projectId, members.projectId))
    .where(eq(members.userId, userId))
    .groupBy(tracks.projectId)
    .as("track_counts");

  const rows = db
    .select({
      ...getColumns(projects),
      role: members.role,
      trackCount: sql<number>`coalesce(${trackCounts.liveCount}, 0)::int`,
      archivedTrackCount: sql<number>`coalesce(${trackCounts.archivedCount}, 0)::int`,
      lastActivityAt: sql<Date | null>`(
        select max(${activity.createdAt}) from ${activity} where ${activity.projectId} = ${projects.id}
      )`.mapWith(activity.createdAt),
    })
    .from(projects)
    .innerJoin(members, eq(projects.id, members.projectId))
    .leftJoin(trackCounts, eq(trackCounts.projectId, projects.id))
    .where(eq(members.userId, userId));
  const [found, unread] = await Promise.all([rows, unreadByProject(userId)]);
  return found.map((row) => ({
    ...row,
    unreadComments: unread.get(row.id) ?? 0,
  }));
}
