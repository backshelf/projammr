import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNull,
  lt,
  ne,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import {
  placeTrackInCollection,
  purgeCollection,
} from "../../entities/collection/queries.js";
import { purgeTrack } from "../../entities/track/queries.js";
import { DAY_MS } from "../../lib/duration.js";
import { errorFields, log } from "../../lib/log.js";
import { type Tx, withTrash } from "../index.js";
import { publicUserColumns, publicUserSchema, users } from "../schema/auth.js";
import { collections, collectionTracks } from "../schema/collections.js";
import { notes } from "../schema/notes.js";
import { sessions } from "../schema/sessions.js";
import { trackAudios, trackRelations, tracks } from "../schema/tracks.js";
import {
  trash,
  TRASH_DAYS,
  type TrashedLinks,
  trashExpiry,
} from "../schema/trash.js";
import { purgeNotesTrashedBefore } from "./notes.js";
import {
  maybeAutoEnqueueAudioAnalysis,
  outstandingAnalysis,
} from "./track-audio-queue.js";

const logger = log("trash");

/** The kinds a project's trash holds. A note's trash is its owner's; see `notes.ts`. */
export const PROJECT_TRASH_KINDS = ["track", "collection"] as const;
export const projectTrashKindSchema = z.enum(PROJECT_TRASH_KINDS);
export type ProjectTrashKind = z.infer<typeof projectTrashKindSchema>;

/** Whether deleting one of `kind` moves it to its project's trash. */
export const hasTrash = (kind: string): kind is ProjectTrashKind =>
  (PROJECT_TRASH_KINDS as readonly string[]).includes(kind);

/**
 * What a restore could not put back, because it is gone or was given to
 * something else meanwhile.
 */
export const restoreLossSchema = z.object({
  collections: z
    .number()
    .int()
    .describe("Running orders whose collection is gone or in another project"),
  sessions: z
    .number()
    .int()
    .describe("Sessions deleted, or linked to another track, meanwhile"),
  lyrics: z
    .number()
    .int()
    .describe(
      "Lyrics their author has edited, linked elsewhere or deleted meanwhile"
    ),
});
export type RestoreLoss = z.infer<typeof restoreLossSchema>;

/** How one kind goes into its project's trash and comes back out of it. */
type Trashable = {
  table: typeof tracks | typeof collections;
  /** The entry's column naming a row of the kind. */
  entry: typeof trash.trackId | typeof trash.collectionId;
  entryFor(id: number, links: TrashedLinks): typeof trash.$inferInsert;
  /** Locks whatever has to be held before the rows themselves are. */
  lockAhead(tx: Tx, ids: number[]): Promise<void>;
  /** Lets go of what something else may need meanwhile, and answers it by row. */
  detach(tx: Tx, ids: number[]): Promise<Map<number, TrashedLinks>>;
  /** Puts back what {@link detach} let go of, as far as it can. */
  reattach(
    tx: Tx,
    row: { id: number; projectId: number; links: TrashedLinks },
    actorId: string
  ): Promise<RestoreLoss>;
  /** Deletes the row for good, if it has been in the trash since before `before`. */
  purge(id: number, before?: Date): Promise<unknown>;
};

const noLoss = (): RestoreLoss => ({ collections: 0, sessions: 0, lyrics: 0 });

/** Writes a row back without calling it an edit: the lists sort by when one was last made. */
const keepUpdatedAt = <T extends typeof sessions | typeof notes>(table: T) => ({
  updatedAt: sql`${table.updatedAt}`,
});

/** Drops relations that would reach across projects: one side moved while the other was in the trash. */
async function dropCrossProjectRelations(tx: Tx, trackId: number) {
  await tx.execute(sql`
    delete from ${trackRelations} r
     using ${tracks} a, ${tracks} b
     where a.id = r.from_track_id and b.id = r.to_track_id
       and a.project_id <> b.project_id
       and ${trackId} in (r.from_track_id, r.to_track_id)
  `);
}

const TRASHABLE: Record<ProjectTrashKind, Trashable> = {
  track: {
    table: tracks,
    entry: trash.trackId,
    entryFor: (trackId, links) => ({ trackId, links }),

    // `collections -> tracks`, the order a move of a collection takes them in.
    async lockAhead(tx, ids) {
      await tx
        .select({ id: collections.id })
        .from(collections)
        .where(
          inArray(
            collections.id,
            tx
              .select({ id: collectionTracks.collectionId })
              .from(collectionTracks)
              .where(inArray(collectionTracks.trackId, ids))
          )
        )
        .orderBy(asc(collections.id))
        .for("no key update");
    },

    async detach(tx, ids) {
      const links = new Map<number, TrashedLinks>(ids.map((id) => [id, {}]));

      const memberships = await tx
        .delete(collectionTracks)
        .where(inArray(collectionTracks.trackId, ids))
        .returning();
      for (const { trackId, collectionId, trackNumber } of memberships) {
        const held = links.get(trackId)!;
        (held.memberships ??= []).push({ collectionId, trackNumber });
      }

      const held = await tx
        .select({
          id: sessions.id,
          main: sessions.main,
          trackId: sessions.trackId,
        })
        .from(sessions)
        .where(inArray(sessions.trackId, ids))
        .orderBy(asc(sessions.id))
        .for("update");
      for (const { id, main, trackId } of held) {
        (links.get(trackId!)!.sessions ??= []).push({ id, main });
      }
      await tx
        .update(sessions)
        .set({ trackId: null, ...keepUpdatedAt(sessions) })
        .where(inArray(sessions.trackId, ids));

      const lyrics = await tx
        .select({
          id: notes.id,
          version: notes.version,
          trackId: notes.trackId,
        })
        .from(notes)
        .where(inArray(notes.trackId, ids))
        .for("update");
      for (const { id, version, trackId } of lyrics) {
        links.get(trackId!)!.lyrics = { noteId: id, version };
      }
      await tx
        .update(notes)
        .set({ trackId: null, ...keepUpdatedAt(notes) })
        .where(inArray(notes.trackId, ids));

      return links;
    },

    async reattach(tx, { id, projectId, links }, actorId) {
      const loss = noLoss();

      for (const membership of links.memberships ?? []) {
        const placed = await placeTrackInCollection(
          tx,
          projectId,
          membership.collectionId,
          id,
          membership.trackNumber
        );
        if (!placed) loss.collections++;
      }

      const wanted = links.sessions ?? [];
      if (wanted.length > 0) {
        const relinked = await tx
          .update(sessions)
          // Main last, and only one: another may have been linked and made
          // main in the moment before the track went.
          .set({ trackId: id, main: false, ...keepUpdatedAt(sessions) })
          .where(
            and(
              inArray(
                sessions.id,
                wanted.map((session) => session.id)
              ),
              eq(sessions.projectId, projectId),
              isNull(sessions.trackId)
            )
          )
          .returning({ id: sessions.id });
        loss.sessions += wanted.length - relinked.length;

        const main = wanted.find(
          (session) =>
            session.main && relinked.some((row) => row.id === session.id)
        );
        const [taken] = await tx
          .select({ id: sessions.id })
          .from(sessions)
          .where(and(eq(sessions.trackId, id), eq(sessions.main, true)));
        if (main && !taken) {
          await tx
            .update(sessions)
            .set({ main: true, ...keepUpdatedAt(sessions) })
            .where(eq(sessions.id, main.id));
        }
      }

      if (links.lyrics) {
        const { noteId, version } = links.lyrics;
        const [relinked] = await tx
          .update(notes)
          .set({ trackId: id, ...keepUpdatedAt(notes) })
          .where(
            and(
              eq(notes.id, noteId),
              isNull(notes.trackId),
              // Linking shows a note to the whole project, so words written
              // since it went back to its author are only the author's to share.
              or(eq(notes.version, version), eq(notes.authorId, actorId)),
              sql`not exists (select 1 from ${trash} where ${trash.noteId} = ${noteId})`,
              sql`not exists (select 1 from ${notes} taken where taken.track_id = ${id})`
            )
          )
          .returning({ id: notes.id });
        if (!relinked) {
          loss.lyrics++;
          // Deleted in their own right since: their own restore links them.
          await tx
            .update(trash)
            .set({ links: { trackId: id } })
            .where(
              and(eq(trash.noteId, noteId), sql`not ${trash.links} ? 'trackId'`)
            );
        }
      }

      await dropCrossProjectRelations(tx, id);
      return loss;
    },

    purge: purgeTrack,
  },

  collection: {
    table: collections,
    entry: trash.collectionId,
    entryFor: (collectionId, links) => ({ collectionId, links }),
    lockAhead: async () => {},
    // Nothing needs a trashed collection's running order, so it stays put.
    detach: async () => new Map(),
    async reattach(tx, { id, projectId }) {
      // A track can have moved to another project while this was out of sight.
      await tx.delete(collectionTracks).where(
        and(
          eq(collectionTracks.collectionId, id),
          inArray(
            collectionTracks.trackId,
            tx
              .select({ id: tracks.id })
              .from(tracks)
              .innerJoin(
                collectionTracks,
                eq(collectionTracks.trackId, tracks.id)
              )
              .where(
                and(
                  eq(collectionTracks.collectionId, id),
                  ne(tracks.projectId, projectId)
                )
              )
          )
        )
      );
      return noLoss();
    },
    purge: purgeCollection,
  },
};

const inTrash = (entry: Trashable["entry"], id: SQL | typeof tracks.id) =>
  sql`exists (select 1 from ${trash} where ${entry} = ${id})`;

/**
 * Moves rows of `projectId` to its trash and answers the ids that went. Ids
 * of another project, or already there, are left out.
 */
export async function trashEntities(
  kind: ProjectTrashKind,
  projectId: number,
  ids: number[],
  actorId: string | null
): Promise<number[]> {
  if (ids.length === 0) return [];
  const { table, entry, entryFor, lockAhead, detach } = TRASHABLE[kind];

  return withTrash(async (tx) => {
    await lockAhead(tx, ids);
    const rows = await tx
      .select({ id: table.id })
      .from(table)
      .where(
        and(
          inArray(table.id, ids),
          eq(table.projectId, projectId),
          sql`not ${inTrash(entry, table.id as typeof tracks.id)}`
        )
      )
      .orderBy(asc(table.id))
      .for("no key update");
    const going = rows.map((row) => row.id);
    if (going.length === 0) return [];

    const links = await detach(tx, going);
    // Two deletes of one row at once: the second waited on the row above and
    // finds the first one's entry here.
    const entries = await tx
      .insert(trash)
      .values(
        going.map((id) => ({
          ...entryFor(id, links.get(id) ?? {}),
          trashedBy: actorId,
        }))
      )
      .onConflictDoNothing()
      .returning({ id: entry });
    return entries.map((row) => row.id!).sort((a, b) => a - b);
  });
}

/** Moves one row to its project's trash and answers it; 404 when there is none to move. */
export async function trashEntity<
  Row extends { id: number; projectId: number },
>(
  kind: ProjectTrashKind,
  row: Row | undefined,
  actorId: string | null
): Promise<Row> {
  const [gone] = row
    ? await trashEntities(kind, row.projectId, [row.id], actorId)
    : [];
  if (!row || gone === undefined) throw new HTTPException(404);
  return row;
}

/** One thing in a project's trash. */
export const trashedEntitySchema = z.object({
  kind: projectTrashKindSchema,
  id: z.number().int(),
  title: z.string(),
  /** Whether it was archived when it was deleted, and comes back so. */
  archived: z.boolean(),
  trashedAt: z.date(),
  /** When it is deleted for good. */
  expiresAt: z.date(),
  /** Who deleted it; null once their account is gone. */
  trashedBy: publicUserSchema.nullable(),
});
export type TrashedEntity = z.infer<typeof trashedEntitySchema>;

/** What is in a project's trash, last deleted first. */
export async function listProjectTrash(
  projectId: number
): Promise<TrashedEntity[]> {
  return withTrash(async (tx) => {
    const found: TrashedEntity[] = [];
    for (const kind of PROJECT_TRASH_KINDS) {
      const { table, entry } = TRASHABLE[kind];
      const rows = await tx
        .select({
          id: table.id,
          title: table.title,
          archivedAt: table.archivedAt,
          trashedAt: trash.trashedAt,
          trashedBy: publicUserColumns,
        })
        .from(trash)
        .innerJoin(table, eq(table.id, entry))
        .leftJoin(users, eq(users.id, trash.trashedBy))
        .where(eq(table.projectId, projectId))
        .orderBy(desc(trash.trashedAt), desc(trash.id));
      found.push(
        ...rows.map(({ archivedAt, ...row }) => ({
          ...row,
          kind,
          archived: archivedAt != null,
          expiresAt: trashExpiry(row.trashedAt),
        }))
      );
    }
    return found.sort((a, b) => b.trashedAt.getTime() - a.trashedAt.getTime());
  });
}

/** Names things in a project's trash: what a restore or a delete for good takes. */
export const trashSelectionSchema = z.object({
  items: z
    .array(
      z.object({
        kind: projectTrashKindSchema,
        id: z.number().int().positive(),
      })
    )
    .min(1)
    .max(1000),
});
export type TrashSelection = z.infer<typeof trashSelectionSchema>["items"];

export const trashItemSchema = z.object({
  kind: projectTrashKindSchema,
  id: z.number().int(),
});

export const restoredSchema = z.object({
  restored: z.array(trashItemSchema),
  lost: restoreLossSchema,
});
export type Restored = z.infer<typeof restoredSchema>;

const idsOf = (items: TrashSelection, kind: ProjectTrashKind) => [
  ...new Set(items.filter((item) => item.kind === kind).map((item) => item.id)),
];

/**
 * Takes things back out of a project's trash, all in one transaction, and
 * answers which came back and what could not come with them. An item that is
 * not in this project's trash is left out.
 */
export async function restoreEntities(
  projectId: number,
  items: TrashSelection,
  actorId: string
): Promise<Restored> {
  const result = await withTrash(async (tx) => {
    const restored: Restored["restored"] = [];
    const lost = noLoss();

    // Collections first, so a track deleted with one finds its place in it.
    for (const kind of ["collection", "track"] as const) {
      const ids = idsOf(items, kind);
      if (ids.length === 0) continue;
      const { table, entry, reattach } = TRASHABLE[kind];
      const rows = await tx
        .select({
          id: table.id,
          projectId: table.projectId,
          entryId: trash.id,
          links: trash.links,
        })
        .from(trash)
        .innerJoin(table, eq(table.id, entry))
        .where(and(inArray(entry, ids), eq(table.projectId, projectId)))
        .for("update", { of: trash });
      // In id order before any is written to, so two restores queue.
      const inOrders = rows.flatMap((row) =>
        (row.links.memberships ?? []).map((m) => m.collectionId)
      );
      await tx
        .select({ id: collections.id })
        .from(collections)
        .where(inArray(collections.id, inOrders))
        .orderBy(asc(collections.id))
        .for("no key update");
      // Running orders fill up from the front, so each track lands on the
      // number it had instead of being pushed along by the next.
      rows.sort((a, b) => firstNumber(a.links) - firstNumber(b.links));

      for (const row of rows) {
        const loss = await reattach(tx, row, actorId);
        lost.collections += loss.collections;
        lost.sessions += loss.sessions;
        lost.lyrics += loss.lyrics;
        await tx.delete(trash).where(eq(trash.id, row.entryId));
        restored.push({ kind, id: row.id });
      }
    }
    return { restored, lost };
  });

  await queueMissedAnalysis(projectId, idsOf(result.restored, "track"));
  return result;
}

const firstNumber = (links: TrashedLinks): number =>
  Math.min(
    Number.MAX_SAFE_INTEGER,
    ...(links.memberships ?? []).flatMap((m) => m.trackNumber ?? [])
  );

/** An analysis that came up while its track was in the trash found nothing to measure. */
async function queueMissedAnalysis(projectId: number, trackIds: number[]) {
  if (trackIds.length === 0) return;
  const missed = await withTrash((tx) =>
    tx
      .select({ id: trackAudios.id })
      .from(trackAudios)
      .where(and(inArray(trackAudios.trackId, trackIds), outstandingAnalysis))
  );
  await maybeAutoEnqueueAudioAnalysis(
    missed.map(({ id }) => ({ id, projectId }))
  ).catch((error: unknown) =>
    logger.error("could not queue analysis after a restore", errorFields(error))
  );
}

/**
 * Deletes things in a project's trash for good and answers which went. An item
 * that is not in this project's trash is left out, so nothing live can be
 * deleted this way.
 */
export async function purgeEntities(
  projectId: number,
  items: TrashSelection
): Promise<TrashSelection> {
  const purged: TrashSelection = [];
  for (const kind of PROJECT_TRASH_KINDS) {
    const { table, entry, purge } = TRASHABLE[kind];
    const ids = idsOf(items, kind);
    if (ids.length === 0) continue;
    const rows = await withTrash((tx) =>
      tx
        .select({ id: table.id })
        .from(trash)
        .innerJoin(table, eq(table.id, entry))
        .where(and(inArray(entry, ids), eq(table.projectId, projectId)))
        .orderBy(asc(table.id))
    );
    for (const { id } of rows) {
      if (await purgeOne(() => purge(id))) purged.push({ kind, id });
    }
  }
  return purged;
}

/** Runs one delete for good; false when it was restored or deleted first. */
async function purgeOne(purge: () => Promise<unknown>): Promise<boolean> {
  try {
    await purge();
    return true;
  } catch (error) {
    if (error instanceof HTTPException && error.status === 404) return false;
    throw error;
  }
}

/**
 * Deletes for good what has been in the trash longer than {@link TRASH_DAYS},
 * one item at a time so that one which fails does not keep the rest. Answers
 * how many went.
 */
export async function sweepTrash(now = new Date()): Promise<number> {
  const before = new Date(now.getTime() - TRASH_DAYS * DAY_MS);
  let swept = await purgeNotesTrashedBefore(before);
  for (const kind of PROJECT_TRASH_KINDS) {
    const { entry, purge } = TRASHABLE[kind];
    const due = await withTrash((tx) =>
      tx
        .select({ id: entry })
        .from(trash)
        .where(and(sql`${entry} is not null`, lt(trash.trashedAt, before)))
        .orderBy(asc(trash.trashedAt))
    );
    for (const { id } of due) {
      try {
        if (await purgeOne(() => purge(id!, before))) swept++;
      } catch (error) {
        logger.error(`could not empty a ${kind} from the trash`, {
          id,
          ...errorFields(error),
        });
      }
    }
  }
  return swept;
}
