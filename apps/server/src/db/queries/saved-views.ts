import { and, asc, eq, getTableColumns, or } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { db } from "../index.js";
import { isUniqueViolation } from "../unique-violation.js";
import { users } from "../schema/auth.js";
import { rawSavedViewKindEnum } from "../schema/enums.js";
import {
  editSavedViewSchema,
  newSavedViewSchema,
  type SavedView,
  savedViews,
  savedViewSchema,
  type SavedViewWithOwner,
  savedViewWithOwnerSchema,
} from "../schema/saved-views.js";
import { type MemberRole, roleSatisfies } from "./authorization.js";

export {
  savedViewSchema,
  savedViewWithOwnerSchema,
  newSavedViewSchema,
  editSavedViewSchema,
};

export const savedViewKindSchema = z.enum(rawSavedViewKindEnum);
export type SavedViewKind = z.infer<typeof savedViewKindSchema>;

/** The member a saved-view query acts for, and their role in the project. */
type Actor = { id: string; role: MemberRole };

/**
 * The single saved-view authorization predicate shared by every write query
 * (`updateSavedView`, `deleteSavedView`) and the response serializer.
 *
 * Writes require at least the editor role. Only the view's owner may share or
 * unshare it; either the owner or a project admin/owner may edit the rest or
 * delete it.
 */
function savedViewPermissions(
  view: { ownerId: string },
  actor: Actor
): { canShare: boolean; canDelete: boolean } {
  const isOwner = view.ownerId === actor.id;
  const canWrite = roleSatisfies(actor.role, "editor");
  const isAdmin = roleSatisfies(actor.role, "admin");
  return {
    canShare: canWrite && isOwner,
    canDelete: canWrite && (isOwner || isAdmin),
  };
}

function withPermissions<V extends { ownerId: string }>(
  view: V,
  actor: Actor
): V & { canShare: boolean; canDelete: boolean } {
  return { ...view, ...savedViewPermissions(view, actor) };
}

/** The caller's own views plus every shared one, each with its owner and caller permissions. */
export async function getSavedViews(
  projectId: number,
  actor: Actor,
  kind?: SavedViewKind
): Promise<SavedViewWithOwner[]> {
  const rows = await db
    .select({
      ...getTableColumns(savedViews),
      owner: { id: users.id, name: users.name },
    })
    .from(savedViews)
    .innerJoin(users, eq(users.id, savedViews.ownerId))
    .where(
      and(
        eq(savedViews.projectId, projectId),
        kind ? eq(savedViews.kind, kind) : undefined,
        or(eq(savedViews.ownerId, actor.id), eq(savedViews.shared, true))
      )
    )
    .orderBy(asc(savedViews.name), asc(savedViews.id));

  return rows.map((row) => withPermissions(row, actor));
}

/**
 * Creates a view owned by the caller, or overwrites the caller's own view with
 * the same name for that kind. Another member's same-named view is untouched.
 */
export async function createSavedView(
  projectId: number,
  actor: Actor,
  data: z.infer<typeof newSavedViewSchema>
): Promise<SavedView> {
  const [row] = await db
    .insert(savedViews)
    .values({ ...data, projectId, ownerId: actor.id })
    .onConflictDoUpdate({
      target: [
        savedViews.projectId,
        savedViews.kind,
        savedViews.ownerId,
        savedViews.name,
      ],
      set: { config: data.config, updatedAt: new Date() },
    })
    .returning();
  if (!row) throw new Error("Failed to create saved view");
  return withPermissions(row, actor);
}

/**
 * The owner edits their view; an admin or owner of the project may edit anyone's,
 * except whether it is shared, which is the owner's call alone. Anyone else
 * gets the 404 a missing view gets, whether or not the view is shared with
 * them.
 */
export async function updateSavedView(
  projectId: number,
  viewId: number,
  actor: Actor,
  data: z.infer<typeof editSavedViewSchema>
): Promise<SavedView> {
  const changesSharing = data.shared !== undefined;

  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: savedViews.id, ownerId: savedViews.ownerId })
      .from(savedViews)
      .where(
        and(eq(savedViews.projectId, projectId), eq(savedViews.id, viewId))
      )
      .for("update");
    if (!existing) throw new HTTPException(404);

    const perms = savedViewPermissions(existing, actor);
    if (!perms.canDelete) throw new HTTPException(404);
    if (changesSharing && !perms.canShare) {
      throw new HTTPException(403, {
        message: "Only the view's owner can share or unshare it",
      });
    }

    try {
      const [row] = await tx
        .update(savedViews)
        .set({ ...data, updatedAt: new Date() })
        .where(eq(savedViews.id, existing.id))
        .returning();
      if (!row) throw new HTTPException(404);
      return withPermissions(row, actor);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new HTTPException(409, {
          message: "A saved view with that name already exists",
        });
      }
      throw error;
    }
  });
}

/** The owner, or an admin or owner of the project, deletes a view. */
export async function deleteSavedView(
  projectId: number,
  viewId: number,
  actor: Actor
): Promise<SavedView> {
  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: savedViews.id, ownerId: savedViews.ownerId })
      .from(savedViews)
      .where(
        and(eq(savedViews.projectId, projectId), eq(savedViews.id, viewId))
      )
      .for("update");
    if (!existing || !savedViewPermissions(existing, actor).canDelete) {
      throw new HTTPException(404);
    }

    const [row] = await tx
      .delete(savedViews)
      .where(eq(savedViews.id, existing.id))
      .returning();
    if (!row) throw new HTTPException(404);
    return withPermissions(row, actor);
  });
}
