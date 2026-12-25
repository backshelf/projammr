import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { db, type Tx } from "../index.js";
import { everyRowOf } from "../live-views.js";
import { collections } from "../schema/collections.js";
import { isUniqueViolation } from "../unique-violation.js";
import {
  type NewStatus,
  type Status,
  type StatusCreate,
  statuses,
} from "../schema/statuses.js";
import { tracks } from "../schema/tracks.js";
import { recordActivity } from "./activity.js";
import { isStatusUsable, type ProjectResolution } from "./authorization.js";

type Executor = typeof db | Tx;

/**
 * The statuses every project starts with, in order, its own to rename,
 * recolour, reorder and delete. The `project-statuses-backfill` migration gave
 * the projects before it the same three; a migration cannot import these.
 */
const DEFAULT_STATUSES = [
  {
    name: "To Do",
    percentage: 0,
    colourHex: "#8A8A8A",
    description: "Work has not started yet.",
  },
  {
    name: "In Progress",
    percentage: 50,
    colourHex: "#4A7FD4",
    description: "Being worked on now.",
  },
  {
    name: "Complete",
    percentage: 100,
    colourHex: "#4CAF7A",
    description: "Finished.",
  },
] as const;

/** Gives a new project its starting statuses, inside the transaction creating it. */
export async function seedStatuses(
  exec: Executor,
  projectId: number
): Promise<void> {
  await exec
    .insert(statuses)
    .values(
      DEFAULT_STATUSES.map((status, rank) => ({ ...status, projectId, rank }))
    );
}

/** Body for reordering a project's statuses: every one of them, once. */
export const statusOrderSchema = z.object({
  ids: z.array(z.number().int().positive()).min(1),
});

/** Why a write to a global status is refused, whoever asks. */
export const GLOBAL_STATUS_CHANGE_REFUSAL = "Cannot change global statuses";
export const GLOBAL_STATUS_DELETE_REFUSAL = "Cannot delete global statuses";

/** How a status reads in the activity feed: its name and its percentage. */
function statusChangeLabel(
  status: Pick<Status, "name" | "percentage">
): string {
  return `${status.name} ${status.percentage}%`;
}

/**
 * Resolver for `authorizeProject`: a status carries its project id. Seeded
 * statuses carry none — they are shared by every project, so they answer
 * `"global"` and the caller decides what that means for the request.
 */
export async function projectIdForStatus(
  statusId: number
): Promise<ProjectResolution | "global"> {
  if (Number.isNaN(statusId)) return null;
  const [row] = await db
    .select({ projectId: statuses.projectId })
    .from(statuses)
    .where(eq(statuses.id, statusId));
  if (!row) return null;
  return row.projectId ?? "global";
}

export async function getStatus(statusId: number) {
  const [result] = await db
    .select()
    .from(statuses)
    .where(eq(statuses.id, statusId));

  return result;
}

const inOrder = [
  asc(statuses.rank),
  asc(statuses.percentage),
  asc(statuses.id),
] as const;

/**
 * A project's statuses in its own order. Every project is created with some,
 * so the seeded global ones answer only for a row inserted without any.
 */
export async function getStatusesInProject(
  projectId: number
): Promise<Status[]> {
  const own = await db
    .select()
    .from(statuses)
    .where(eq(statuses.projectId, projectId))
    .orderBy(...inOrder);
  if (own.length > 0) return own;

  return db
    .select()
    .from(statuses)
    .where(isNull(statuses.projectId))
    .orderBy(asc(statuses.percentage), asc(statuses.id));
}

/**
 * The status a new track or collection takes when its write names none: the
 * one the project's settings choose if it still has it, else the first in its
 * list. Undefined, for the column default, when the project has none at all.
 * Read on the caller's transaction when it holds one, as
 * {@link isStatusUsable} is.
 */
export async function defaultStatusId(
  projectId: number,
  chosenId: number,
  exec: Executor = db
): Promise<number | undefined> {
  if (await isStatusUsable(chosenId, projectId, exec)) return chosenId;
  const [first] = await exec
    .select({ id: statuses.id })
    .from(statuses)
    .where(eq(statuses.projectId, projectId))
    .orderBy(...inOrder)
    .limit(1);
  return first?.id;
}

/**
 * Locks a project's statuses for the rest of the transaction and answers them
 * in order, so two writes to the same list queue.
 */
async function lockStatuses(tx: Tx, projectId: number): Promise<Status[]> {
  const rows = await tx
    .select()
    .from(statuses)
    .where(eq(statuses.projectId, projectId))
    .orderBy(asc(statuses.id))
    .for("update");
  return rows.sort(
    (a, b) => a.rank - b.rank || a.percentage - b.percentage || a.id - b.id
  );
}

/** Numbers a project's statuses from 0 in the order `ids` gives. */
async function writeOrder(
  tx: Tx,
  projectId: number,
  ids: readonly number[]
): Promise<void> {
  if (ids.length === 0) return;
  await tx.execute(sql`
    update ${statuses}
    set rank = v.rank
    from (values ${sql.join(
      ids.map((id, rank) => sql`(${id}::int, ${rank}::int)`),
      sql`, `
    )}) as v(id, rank)
    where ${statuses.projectId} = ${projectId}
      and ${statuses.id} = v.id
  `);
}

/**
 * Adds a status. It takes its place by its percentage, after the last one that
 * is no further along, so "Mastering 80%" does not land below "Complete".
 */
export async function createStatus(data: StatusCreate, actorId: string) {
  const { projectId } = data;
  let result: Status | undefined;
  try {
    result = await db.transaction(async (tx) => {
      const existing =
        projectId == null ? [] : await lockStatuses(tx, projectId);
      const rank =
        existing.findLastIndex(
          (status) => status.percentage <= (data.percentage ?? 0)
        ) + 1;
      const [created] = await tx
        .insert(statuses)
        .values({ ...data, rank })
        .returning();
      if (created && projectId != null) {
        await writeOrder(
          tx,
          projectId,
          existing.map((status) => status.id).toSpliced(rank, 0, created.id)
        );
      }
      return created;
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new HTTPException(409, {
        message: "A status with that name already exists",
      });
    }
    throw error;
  }
  if (!result)
    throw new Error(`Failed to create status: ${JSON.stringify(data)}`);

  // A status created with no project is global (seeded, not project work)
  // and has no project feed to land in.
  if (result.projectId != null) {
    await recordActivity({
      projectId: result.projectId,
      entityType: "project",
      entityId: result.projectId,
      userId: actorId,
      action: "updated",
      before: { status: null },
      after: { status: statusChangeLabel(result) },
    });
  }

  return result;
}

export async function updateStatus(
  id: number,
  data: Partial<
    Pick<
      Status | NewStatus,
      "name" | "percentage" | "description" | "colourHex"
    >
  >,
  actorId: string
) {
  const existing = await getStatus(id);
  if (!existing) throw new HTTPException(404);

  if (existing.projectId === null) {
    throw new HTTPException(403, { message: GLOBAL_STATUS_CHANGE_REFUSAL });
  }

  let result: Status | undefined;
  try {
    [result] = await db
      .update(statuses)
      .set(data)
      .where(eq(statuses.id, id))
      .returning();
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new HTTPException(409, {
        message: "A status with that name already exists",
      });
    }
    throw error;
  }

  if (!result) throw new HTTPException(404);

  await recordActivity({
    projectId: existing.projectId,
    entityType: "project",
    entityId: existing.projectId,
    userId: actorId,
    action: "updated",
    before: { status: statusChangeLabel(existing) },
    after: { status: statusChangeLabel(result) },
  });

  return result;
}

/**
 * Puts a project's statuses in the order `ids` names, which must be every one
 * of them exactly once.
 */
export async function reorderStatuses(
  projectId: number,
  ids: number[]
): Promise<Status[]> {
  await db.transaction(async (tx) => {
    const existing = await lockStatuses(tx, projectId);
    const named = new Set(ids);
    if (
      named.size !== ids.length ||
      ids.length !== existing.length ||
      existing.some((status) => !named.has(status.id))
    ) {
      throw new HTTPException(400, {
        message: "Name every status of the project exactly once",
      });
    }
    await writeOrder(tx, projectId, ids);
  });
  return getStatusesInProject(projectId);
}

/**
 * Deletes a project's status. Its tracks and collections, those in the trash
 * too, move to the first of the statuses left, in the same transaction and
 * without touching their
 * `updated_at`: the list changed, not the rows. A project always keeps one, so
 * the last cannot go.
 *
 * Global statuses — the seeded ones, identified by carrying no project —
 * cannot be deleted from any one project. The route resolver refuses these
 * first; the guard here covers any other caller.
 */
export async function deleteStatus(id: number, actorId: string) {
  const existing = await getStatus(id);
  if (!existing) throw new HTTPException(404);

  const { projectId } = existing;
  if (projectId === null) {
    throw new HTTPException(403, { message: GLOBAL_STATUS_DELETE_REFUSAL });
  }

  const result = await db.transaction(async (tx) => {
    const list = await lockStatuses(tx, projectId);
    if (!list.some((status) => status.id === id)) throw new HTTPException(404);
    const next = list.find((status) => status.id !== id);
    if (!next) {
      throw new HTTPException(409, {
        message: "A project needs at least one status",
      });
    }
    for (const table of [tracks, collections]) {
      await tx.execute(sql`
        update ${everyRowOf(table)}
        set ${sql.identifier(table.statusId.name)} = ${next.id}
        where ${and(eq(table.projectId, projectId), eq(table.statusId, id))}
      `);
    }
    const [deleted] = await tx
      .delete(statuses)
      .where(eq(statuses.id, id))
      .returning();
    return deleted;
  });

  if (!result) throw new HTTPException(404);

  await recordActivity({
    projectId,
    entityType: "project",
    entityId: projectId,
    userId: actorId,
    action: "updated",
    before: { status: statusChangeLabel(result) },
    after: { status: null },
  });

  return result;
}

export function calculateStatus(statusHavers: { status?: Status | null }[]) {
  const total = 100 * statusHavers.length;
  const actual = statusHavers.reduce(
    (acc, cur) => acc + (cur.status?.percentage || 0),
    0
  );

  return total > 0 ? (actual / total) * 100 : 0;
}
