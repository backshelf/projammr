import { and, asc, eq, or } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { db } from "../index.js";
import { collections } from "../schema/collections.js";
import { pins, type Pin, type PinKind } from "../schema/pins.js";
import { tracks } from "../schema/tracks.js";
import { requireMembership } from "./authorization.js";

/** The project's tracks and collections this user has pinned, oldest pin first. */
export async function getPins(
  userId: string,
  projectId: number
): Promise<Pin[]> {
  const rows = await db
    .select({ trackId: pins.trackId, collectionId: pins.collectionId })
    .from(pins)
    .leftJoin(tracks, eq(tracks.id, pins.trackId))
    .leftJoin(collections, eq(collections.id, pins.collectionId))
    .where(
      and(
        eq(pins.userId, userId),
        or(
          eq(tracks.projectId, projectId),
          eq(collections.projectId, projectId)
        )
      )
    )
    .orderBy(asc(pins.createdAt), asc(pins.id));

  return rows.flatMap(({ trackId, collectionId }): Pin[] => {
    if (trackId !== null) return [{ kind: "track", id: trackId }];
    if (collectionId !== null)
      return [{ kind: "collection", id: collectionId }];
    return [];
  });
}

/** Pins something in a project the user is a member of; a second pin changes nothing. */
export async function addPin(
  userId: string,
  kind: PinKind,
  id: number
): Promise<void> {
  const table = kind === "track" ? tracks : collections;
  const [target] = await db
    .select({ projectId: table.projectId })
    .from(table)
    .where(eq(table.id, id));
  if (!target) throw new HTTPException(404);
  await requireMembership(userId, target.projectId, "viewer");

  await db
    .insert(pins)
    .values({
      userId,
      ...(kind === "track" ? { trackId: id } : { collectionId: id }),
    })
    .onConflictDoNothing();
}

/** Takes the user's own pin off, wherever it points; no pin is no error. */
export async function removePin(
  userId: string,
  kind: PinKind,
  id: number
): Promise<void> {
  const column = kind === "track" ? pins.trackId : pins.collectionId;
  await db.delete(pins).where(and(eq(pins.userId, userId), eq(column, id)));
}
