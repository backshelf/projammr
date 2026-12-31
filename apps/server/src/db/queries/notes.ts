import {
  and,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  type SQL,
  sql,
} from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { blockLines, noteSummaryText } from "../../lib/block-text.js";
import { notesMasterKeys } from "../../lib/env.js";
import {
  type Envelope,
  newEnvelope,
  openJson,
  rewrap,
  scopeFor,
  sealJson,
  unwrap,
} from "../../lib/notes-crypto.js";
import { db, type Tx, withTrash } from "../index.js";
import { type ActivityCollector, recordActivity } from "./activity.js";
import { users } from "../schema/auth.js";
import { blockDocumentSchema, type BlockDocument } from "../schema/base.js";
import { type Note, notes, noteVersions } from "../schema/notes.js";
import { projects } from "../schema/projects.js";
import { tracks } from "../schema/tracks.js";
import { trash, trashExpiry } from "../schema/trash.js";
import { isUniqueViolation } from "../unique-violation.js";
import { extractSnippet, matchingLine } from "./search-match.js";
import {
  isMemberAtLeast,
  type MemberRole,
  memberRole,
  roleSatisfies,
} from "./authorization.js";

/** The track a note is linked to, as a note's readers need to see it. */
type TrackRef = {
  id: number;
  title: string;
  projectId: number;
  projectName: string;
};

export type NoteSummary = {
  id: number;
  title: string;
  preview: string;
  pinned: boolean;
  lyricsMode: boolean;
  updatedAt: Date;
  createdAt: Date;
  track: TrackRef | null;
};

type NoteAuthor = { id: string; name: string; image: string | null };

/** What the caller may do — the client renders from this, never re-derives it. */
export type NoteRights = { write: boolean; unlink: boolean; delete: boolean };

export const noteRightsSchema = z.object({
  write: z.boolean(),
  unlink: z.boolean(),
  delete: z.boolean(),
});

export type NoteDetail = NoteSummary & {
  body: BlockDocument;
  version: number;
  author: NoteAuthor | null;
  can: NoteRights;
};

/** The REST route and the MCP notebook tools both answer a note's linked track this way. */
export const trackRefSchema = z.object({
  id: z.number(),
  title: z.string(),
  projectId: z.number(),
  projectName: z.string(),
});

const noteAuthorSchema = z.object({
  id: z.string(),
  name: z.string(),
  image: z.string().nullable(),
});

export const noteSummarySchema = z.object({
  id: z.number(),
  title: z.string(),
  preview: z.string(),
  pinned: z.boolean(),
  lyricsMode: z.boolean(),
  updatedAt: z.date(),
  createdAt: z.date(),
  track: trackRefSchema.nullable(),
});

export const noteDetailSchema = noteSummarySchema.extend({
  body: blockDocumentSchema,
  version: z.number(),
  author: noteAuthorSchema.nullable(),
  can: noteRightsSchema,
});

/** `POST /:id/link` and `link_note` both take just the track to link onto. */
export const linkBodySchema = z.object({
  trackId: z.number().int().positive(),
});

const trackRef = {
  id: tracks.id,
  title: tracks.title,
  projectId: tracks.projectId,
  projectName: projects.name,
};

/** Every column of a left-joined track is null together, when there is no link. */
type JoinedTrack = { [K in keyof TrackRef]: TrackRef[K] | null };

const linkedTrack = (joined: JoinedTrack | null): TrackRef | null => {
  if (!joined) return null;
  const { id, title, projectId, projectName } = joined;
  if (id == null || title == null || projectId == null || projectName == null) {
    return null;
  }
  return { id, title, projectId, projectName };
};

const authorColumns = {
  id: users.id,
  name: users.name,
  image: users.image,
};

type Loaded = {
  /** The stored row, ciphertext included. */
  row: Note;
  track: TrackRef | null;
  author: NoteAuthor | null;
  /** The project the link puts the note in, if it is linked. */
  projectId: number | null;
  isAuthor: boolean;
  /** The caller's membership in that project, if the note is linked. */
  role: MemberRole | null;
};

/**
 * The scope a note's key is wrapped under must match the scope its link puts it
 * in. Linking and unlinking re-wrap on the spot; a track or project delete only
 * nulls `track_id` through the FK, and a track moved between projects changes
 * the project underneath, so the row is checked on every read and re-wrapped
 * when it has drifted. The update is guarded on both `keyScope` and `version`
 * and preserves the database's live `updated_at` so a concurrent write can
 * never be clobbered by a stale reader.
 */
async function repairScope(
  row: Note,
  projectId: number | null,
  exec: typeof db | Tx = db
): Promise<Note> {
  if (projectId == null && row.authorId == null) return row;
  const expected = scopeFor(row.authorId, projectId);
  if (row.keyScope === expected) return row;

  const envelope: Envelope = rewrap(notesMasterKeys, row, expected);
  const [updated] = await exec
    .update(notes)
    .set({ ...envelope, updatedAt: sql`${notes.updatedAt}` })
    .where(
      and(
        eq(notes.id, row.id),
        eq(notes.keyScope, row.keyScope),
        eq(notes.version, row.version)
      )
    )
    .returning();
  return updated ?? row;
}

/**
 * Loads a note the way every route needs it: who is asking decides whether it
 * exists at all. A note the caller may not read answers 404, not 403 — a
 * private note's id must not confirm that a note is there.
 */
async function loadNoteAccess(
  noteId: number,
  userId: string,
  exec: typeof db | Tx = db
): Promise<Loaded> {
  const [found] = await exec
    .select({ row: notes, track: trackRef, author: authorColumns })
    .from(notes)
    .leftJoin(users, eq(users.id, notes.authorId))
    .leftJoin(tracks, eq(tracks.id, notes.trackId))
    .leftJoin(projects, eq(projects.id, tracks.projectId))
    .where(eq(notes.id, noteId));
  if (!found) throw new HTTPException(404);

  const track = linkedTrack(found.track);
  const projectId = track?.projectId ?? null;
  const isAuthor = found.row.authorId != null && found.row.authorId === userId;
  const role = projectId == null ? null : await memberRole(userId, projectId);
  if (!isAuthor && role == null) throw new HTTPException(404);

  const author: NoteAuthor | null =
    found.author?.id != null && found.author.name != null
      ? {
          id: found.author.id,
          name: found.author.name,
          image: found.author.image,
        }
      : null;

  return {
    row: await repairScope(found.row, projectId, exec),
    track,
    author,
    projectId,
    isAuthor,
    role,
  };
}

/**
 * The author always keeps the note, even after leaving the project it is linked
 * to; everyone else reads it through their membership, and writes it from
 * editor upwards. Only the author may delete, except for orphaned shared track
 * lyrics whose original author deleted their account (editable/deletable by
 * project editors).
 */
const noteRights = (a: Loaded): NoteRights => {
  const mayEdit =
    a.isAuthor || (a.role != null && roleSatisfies(a.role, "editor"));
  return {
    write: mayEdit,
    unlink: a.track != null && mayEdit,
    delete:
      a.isAuthor ||
      (a.row.authorId == null &&
        a.role != null &&
        roleSatisfies(a.role, "editor")),
  };
};

type NoteSummaryRow = Pick<
  Note,
  | "id"
  | "pinned"
  | "lyricsMode"
  | "createdAt"
  | "updatedAt"
  | "keyScope"
  | "keyVersion"
  | "wrappedKey"
  | "summary"
>;

const noteSummaryColumns = {
  id: notes.id,
  pinned: notes.pinned,
  lyricsMode: notes.lyricsMode,
  createdAt: notes.createdAt,
  updatedAt: notes.updatedAt,
  keyScope: notes.keyScope,
  keyVersion: notes.keyVersion,
  wrappedKey: notes.wrappedKey,
  summary: notes.summary,
};

const dataKey = (row: Envelope) => unwrap(notesMasterKeys, row);

const summaryOf = (
  row: NoteSummaryRow,
  track: TrackRef | null
): NoteSummary => ({
  id: row.id,
  pinned: row.pinned,
  lyricsMode: row.lyricsMode,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
  track,
  ...openJson<{ title: string; preview: string }>(dataKey(row), row.summary),
});

/**
 * A user's own notebook. Only the small `summary` blob is fetched and opened —
 * `notes.body` is explicitly omitted from the projection.
 */
export async function listNotes(userId: string): Promise<NoteSummary[]> {
  const rows = await db
    .select({ row: noteSummaryColumns, track: trackRef })
    .from(notes)
    .leftJoin(tracks, eq(tracks.id, notes.trackId))
    .leftJoin(projects, eq(projects.id, tracks.projectId))
    .where(eq(notes.authorId, userId))
    .orderBy(desc(notes.pinned), desc(notes.updatedAt));

  return rows.map(({ row, track }) => summaryOf(row, linkedTrack(track)));
}

/** A note whose text answers a search, and the line that does. */
export const noteMatchSchema = z.object({ id: z.number(), line: z.string() });

/**
 * The caller's own notes whose full text answers `q`. Notes are sealed, so
 * this opens every body the user has written: a notebook, not a project.
 */
export async function searchNotes(
  userId: string,
  q: string
): Promise<z.infer<typeof noteMatchSchema>[]> {
  const rows = await db
    .select({
      id: notes.id,
      keyScope: notes.keyScope,
      keyVersion: notes.keyVersion,
      wrappedKey: notes.wrappedKey,
      body: notes.body,
    })
    .from(notes)
    .where(eq(notes.authorId, userId))
    .orderBy(desc(notes.pinned), desc(notes.updatedAt));

  return rows.flatMap((row) => {
    const line = matchingLine(blockLines(openJson(dataKey(row), row.body)), q);
    return line === null
      ? []
      : [{ id: row.id, line: extractSnippet(line, q) ?? line }];
  });
}

/** The id of the note linked to a track as its lyrics, or null when it has none. */
export async function noteIdForTrack(
  trackId: number,
  exec: typeof db | Tx = db
): Promise<number | null> {
  const [row] = await exec
    .select({ id: notes.id })
    .from(notes)
    .where(eq(notes.trackId, trackId));
  return row?.id ?? null;
}

export async function getNote(
  noteId: number,
  userId: string,
  exec: typeof db | Tx = db
): Promise<NoteDetail> {
  const access = await loadNoteAccess(noteId, userId, exec);
  const { row } = access;
  return {
    ...summaryOf(row, access.track),
    body: openJson<BlockDocument>(dataKey(row), row.body),
    version: row.version,
    author: access.author,
    can: noteRights(access),
  };
}

const assertRight = (access: Loaded, right: keyof NoteRights) => {
  if (!noteRights(access)[right]) throw new HTTPException(403);
};

/** The project a track belongs to; a track that is not there answers 404. */
async function projectOfTrack(
  trackId: number,
  exec: typeof db | Tx = db
): Promise<number> {
  const [row] = await exec
    .select({ projectId: tracks.projectId })
    .from(tracks)
    .where(eq(tracks.id, trackId));
  if (!row) throw new HTTPException(404, { message: "Track not found" });
  return row.projectId;
}

async function assertMayLinkTo(userId: string, trackId: number) {
  const projectId = await projectOfTrack(trackId);
  if (!(await isMemberAtLeast(userId, projectId, "editor"))) {
    throw new HTTPException(403);
  }
  return projectId;
}

const TRACK_TAKEN = "That track already has lyrics";

export type NewNote = {
  trackId?: number | null;
  body: BlockDocument;
  lyricsMode?: boolean;
};

/**
 * A note comes into being with its first content: the client holds a blank
 * draft until something is typed, so the create carries the body and there is
 * never an empty row to tidy up.
 */
export async function createNote(
  userId: string,
  input: NewNote,
  exec: typeof db | Tx = db
): Promise<NoteDetail> {
  const trackId = input.trackId ?? null;
  const projectId =
    trackId == null ? null : await assertMayLinkTo(userId, trackId);

  const { dataKey: key, envelope } = newEnvelope(
    notesMasterKeys,
    scopeFor(userId, projectId)
  );

  const [row] = await exec
    .insert(notes)
    .values({
      authorId: userId,
      trackId,
      lyricsMode: input.lyricsMode ?? true,
      bodyWrittenBy: userId,
      bodyTrackId: trackId,
      ...envelope,
      body: sealJson(key, input.body),
      summary: sealJson(key, noteSummaryText(input.body)),
    })
    .onConflictDoNothing()
    .returning();

  // The insert yields nothing only when it collides with the unique on
  // `track_id` — the track this note was to be linked to already has one.
  if (!row) throw new HTTPException(409, { message: TRACK_TAKEN });

  return getNote(row.id, userId, exec);
}

export type NotePatch = {
  body?: BlockDocument;
  lyricsMode?: boolean;
  pinned?: boolean;
  /** Keep the text `body` replaces however recent the last kept one is. */
  keepReplaced?: boolean;
};

/** How often a writer's own edits leave an earlier text behind. */
const KEEP_EVERY_MINUTES = 10;
/** How many earlier texts a note holds on to. */
const KEPT_PER_NOTE = 50;

/**
 * Copies the text `row` holds into the note's earlier versions, ciphertext and
 * all, and drops the oldest past the limit. Without `always` it does so only
 * when the last one was kept a while ago, so autosave's steps are not.
 */
async function keepText(tx: Tx, row: Note, always: boolean) {
  const ofNote = eq(noteVersions.noteId, row.id);
  if (!always) {
    const since = sql`now() - make_interval(mins => ${KEEP_EVERY_MINUTES})`;
    const [recent] = await tx
      .select({ id: noteVersions.id })
      .from(noteVersions)
      .where(and(ofNote, gt(noteVersions.keptAt, since)))
      .limit(1);
    if (recent) return;
  }

  await tx.insert(noteVersions).values({
    noteId: row.id,
    version: row.version,
    body: row.body,
    summary: row.summary,
    lyricsMode: row.lyricsMode,
    writtenBy: row.bodyWrittenBy,
    writtenAt: row.bodyWrittenAt,
    trackId: row.bodyTrackId,
  });

  const newestDropped = tx
    .select({ id: noteVersions.id })
    .from(noteVersions)
    .where(ofNote)
    .orderBy(desc(noteVersions.id))
    .offset(KEPT_PER_NOTE)
    .limit(1);
  await tx
    .delete(noteVersions)
    .where(and(ofNote, lte(noteVersions.id, newestDropped)));
}

/**
 * One write per save. `version` is the counter the caller loaded; a row that
 * has moved on refuses the write rather than overwriting someone else's edit.
 * Only the fields sent are touched, and the summary follows the body. A body
 * that replaces other text keeps that text, in the same transaction.
 */
export async function saveNote(
  noteId: number,
  userId: string,
  version: number,
  patch: NotePatch,
  exec: typeof db | Tx = db,
  afterCommit?: ActivityCollector
): Promise<NoteDetail> {
  const access = await loadNoteAccess(noteId, userId, exec);
  assertRight(access, "write");
  // Pinning orders the author's own list; nobody else sees the note in one.
  if (patch.pinned !== undefined && !access.isAuthor) {
    throw new HTTPException(403);
  }
  // The text kept below is the one just read, so the write is held to it.
  const stale = () =>
    new HTTPException(409, { message: "This note changed elsewhere" });
  if (version !== access.row.version) throw stale();

  const set: Partial<typeof notes.$inferInsert> = { version: version + 1 };
  let replaces = false;
  if (patch.body !== undefined) {
    const key = dataKey(access.row);
    const held = openJson<BlockDocument>(key, access.row.body);
    set.body = sealJson(key, patch.body);
    set.summary = sealJson(key, noteSummaryText(patch.body));
    if (!Bun.deepEquals(held, patch.body)) {
      set.bodyWrittenBy = userId;
      set.bodyWrittenAt = new Date();
      set.bodyTrackId = access.row.trackId;
      replaces = blockLines(held).some((line) => line.trim() !== "");
    }
  }
  if (patch.lyricsMode !== undefined) set.lyricsMode = patch.lyricsMode;
  if (patch.pinned !== undefined) set.pinned = patch.pinned;

  const expectedTrack =
    access.row.trackId == null
      ? isNull(notes.trackId)
      : eq(notes.trackId, access.row.trackId);

  await exec.transaction(async (tx) => {
    const [updated] = await tx
      .update(notes)
      .set(set)
      .where(
        and(
          eq(notes.id, noteId),
          eq(notes.version, version),
          expectedTrack,
          eq(notes.keyScope, access.row.keyScope)
        )
      )
      .returning({ id: notes.id });
    if (!updated) throw stale();
    if (!replaces) return;
    const always =
      patch.keepReplaced === true || access.row.bodyWrittenBy !== userId;
    await keepText(tx, access.row, always);
  });

  // A lyrics edit is an event on the track, not a diffable field — recorded
  // the same way a link or unlink is, and never carrying the body itself.
  if (patch.body !== undefined && access.track) {
    const track = access.track;
    const diff = {
      projectId: track.projectId,
      entityType: "track" as const,
      entityId: track.id,
      userId,
      before: { lyrics: null },
      after: { lyrics: "edited" },
    };
    if (afterCommit) {
      afterCommit.addDiff(diff);
    } else {
      await recordActivity({ ...diff, action: "updated" });
    }
  }

  return getNote(noteId, userId, exec);
}

export const noteVersionSummarySchema = z.object({
  id: z.number(),
  title: z.string(),
  preview: z.string(),
  lyricsMode: z.boolean(),
  writtenAt: z.date(),
  writtenBy: noteAuthorSchema.nullable(),
});
export type NoteVersionSummary = z.infer<typeof noteVersionSummarySchema>;

export const noteVersionSchema = noteVersionSummarySchema.extend({
  body: blockDocumentSchema,
});

/**
 * The note's earlier texts the caller may see, newest first, or the one
 * `versionId` names. Writing the note is what opens them at all, and anyone
 * but its author sees only those written on the track it is on now: linking a
 * note never shows what was written in private.
 */
async function visibleVersions(
  noteId: number,
  userId: string,
  versionId?: number
) {
  const access = await loadNoteAccess(noteId, userId);
  assertRight(access, "write");
  const rows = await db
    .select({ version: noteVersions, writtenBy: authorColumns })
    .from(noteVersions)
    .leftJoin(users, eq(users.id, noteVersions.writtenBy))
    .where(
      and(
        eq(noteVersions.noteId, noteId),
        versionId === undefined ? undefined : eq(noteVersions.id, versionId),
        // Whoever is not the author reads the note through its track.
        access.isAuthor
          ? undefined
          : eq(noteVersions.trackId, access.track!.id)
      )
    )
    .orderBy(desc(noteVersions.id));
  return { access, rows };
}

type VersionRow = Awaited<ReturnType<typeof visibleVersions>>["rows"][number];

const versionSummaryOf = (
  key: Buffer,
  { version, writtenBy }: VersionRow
): NoteVersionSummary => ({
  id: version.id,
  lyricsMode: version.lyricsMode,
  writtenAt: version.writtenAt,
  writtenBy:
    writtenBy?.id != null && writtenBy.name != null
      ? { id: writtenBy.id, name: writtenBy.name, image: writtenBy.image }
      : null,
  ...openJson<{ title: string; preview: string }>(key, version.summary),
});

export async function listNoteVersions(
  noteId: number,
  userId: string
): Promise<NoteVersionSummary[]> {
  const { access, rows } = await visibleVersions(noteId, userId);
  const key = dataKey(access.row);
  return rows.map((row) => versionSummaryOf(key, row));
}

export async function getNoteVersion(
  noteId: number,
  userId: string,
  versionId: number
): Promise<z.infer<typeof noteVersionSchema>> {
  const { access, rows } = await visibleVersions(noteId, userId, versionId);
  const [row] = rows;
  if (!row) throw new HTTPException(404);
  const key = dataKey(access.row);
  return {
    ...versionSummaryOf(key, row),
    body: openJson<BlockDocument>(key, row.version.body),
  };
}

/** Saves an earlier text over the note, keeping the one it replaces. */
export async function restoreNoteVersion(
  noteId: number,
  userId: string,
  versionId: number,
  expected: number
): Promise<NoteDetail> {
  const { body, lyricsMode } = await getNoteVersion(noteId, userId, versionId);
  return saveNote(noteId, userId, expected, {
    body,
    lyricsMode,
    keepReplaced: true,
  });
}

/** The link a write made or removed, for the activity the route records. */
export type NoteLink = { projectId: number; trackId: number };

export type LinkedNote = { note: NoteDetail; link: NoteLink };

/**
 * Binds a note to a track and re-wraps its key for that track's project, which
 * is what gives the project's members their access. Only the author may hand a
 * note over, and only a note that is not already linked.
 */
export async function linkNote(
  noteId: number,
  userId: string,
  trackId: number
): Promise<LinkedNote> {
  const access = await loadNoteAccess(noteId, userId);
  if (!access.isAuthor || access.row.trackId != null) {
    throw new HTTPException(403);
  }

  const projectId = await assertMayLinkTo(userId, trackId);
  const envelope = rewrap(
    notesMasterKeys,
    access.row,
    scopeFor(access.row.authorId, projectId)
  );

  try {
    const [updated] = await db
      .update(notes)
      .set({ trackId, ...envelope, version: sql`${notes.version} + 1` })
      .where(
        and(
          eq(notes.id, noteId),
          isNull(notes.trackId),
          eq(notes.version, access.row.version)
        )
      )
      .returning({ id: notes.id });
    if (!updated) {
      throw new HTTPException(409, { message: "This note changed elsewhere" });
    }
  } catch (error) {
    // The unique on `track_id` fires on an UPDATE as a plain driver error;
    // `onConflictDoNothing` is insert-only and cannot catch it.
    if (isUniqueViolation(error)) {
      throw new HTTPException(409, { message: TRACK_TAKEN });
    }
    throw error;
  }

  return { note: await getNote(noteId, userId), link: { projectId, trackId } };
}

/** Returns the note to its author's own notebook, re-wrapped for them alone. */
export async function unlinkNote(
  noteId: number,
  userId: string
): Promise<{ note: NoteDetail | null; link: NoteLink }> {
  const access = await loadNoteAccess(noteId, userId);
  const { track } = access;
  if (!track || !noteRights(access).unlink) throw new HTTPException(403);

  const link = { projectId: track.projectId, trackId: track.id };
  const expectedRow = and(
    eq(notes.id, noteId),
    eq(notes.trackId, track.id),
    eq(notes.version, access.row.version)
  );

  if (access.row.authorId == null) {
    // No author remains to return the note to, so the caller's trash takes it.
    if (!(await moveNoteToTrash(expectedRow, userId))) {
      throw new HTTPException(409, { message: "This note changed elsewhere" });
    }
    return { note: null, link };
  }

  const envelope = rewrap(
    notesMasterKeys,
    access.row,
    scopeFor(access.row.authorId, null)
  );
  const [updated] = await db
    .update(notes)
    .set({ trackId: null, ...envelope, version: sql`${notes.version} + 1` })
    .where(expectedRow)
    .returning({ id: notes.id });
  if (!updated) {
    throw new HTTPException(409, { message: "This note changed elsewhere" });
  }

  // An unlinked note belongs to its author alone, so a project member who
  // unlinked someone else's note can no longer read it: they get no note back.
  return {
    note: access.isAuthor ? await getNote(noteId, userId) : null,
    link,
  };
}

/**
 * Puts the note `where` matches in the trash and frees the track it was the
 * lyrics of, which the entry remembers. False when nothing matches.
 */
function moveNoteToTrash(
  where: SQL | undefined,
  userId: string
): Promise<boolean> {
  return withTrash(async (tx) => {
    const [row] = await tx
      .select({ id: notes.id, trackId: notes.trackId })
      .from(notes)
      .where(where)
      .for("update");
    if (!row) return false;

    const [entry] = await tx
      .insert(trash)
      .values({
        noteId: row.id,
        trashedBy: userId,
        links: row.trackId == null ? {} : { trackId: row.trackId },
      })
      .onConflictDoNothing()
      .returning({ id: trash.id });
    if (!entry) return false;

    await tx
      .update(notes)
      .set({ trackId: null, updatedAt: sql`${notes.updatedAt}` })
      .where(eq(notes.id, row.id));
    return true;
  });
}

/**
 * Moves a note to its owner's trash, answering with the link it held so the
 * route can log it.
 */
export async function deleteNote(
  noteId: number,
  userId: string
): Promise<NoteLink | null> {
  const access = await loadNoteAccess(noteId, userId);
  assertRight(access, "delete");
  if (!(await moveNoteToTrash(eq(notes.id, noteId), userId))) {
    throw new HTTPException(404);
  }

  const { track } = access;
  return track && { projectId: track.projectId, trackId: track.id };
}

/**
 * Whose trash a note is in: its author's, or for lyrics whose author is gone,
 * that of whoever deleted them. Nobody else can tell it is there.
 */
const inTrashOf = (userId: string) =>
  eq(sql`coalesce(${notes.authorId}, ${trash.trashedBy})`, userId);

export const trashedNoteSchema = noteSummarySchema
  .pick({ id: true, title: true, preview: true })
  .extend({
    /** Whether it was a track's lyrics, which a restore makes it again. */
    wasLyrics: z.boolean(),
    trashedAt: z.date(),
    /** When it is deleted for good. */
    expiresAt: z.date(),
  });
export type TrashedNote = z.infer<typeof trashedNoteSchema>;

/** The notes in a user's own trash, last deleted first. */
export async function listTrashedNotes(userId: string): Promise<TrashedNote[]> {
  const rows = await withTrash((tx) =>
    tx
      .select({
        row: noteSummaryColumns,
        trashedAt: trash.trashedAt,
        links: trash.links,
      })
      .from(trash)
      .innerJoin(notes, eq(notes.id, trash.noteId))
      .where(inTrashOf(userId))
      .orderBy(desc(trash.trashedAt), desc(trash.id))
  );
  return rows.map(({ row, trashedAt, links }) => {
    const { id, title, preview } = summaryOf(row, null);
    return {
      id,
      title,
      preview,
      wasLyrics: links.trackId !== undefined,
      trashedAt,
      expiresAt: trashExpiry(trashedAt),
    };
  });
}

export const restoredNoteSchema = z.object({
  note: noteDetailSchema,
  linkLost: z
    .boolean()
    .describe(
      "It was a track's lyrics and could not be again: the track is gone, has other lyrics, or is no longer the caller's to edit"
    ),
});

/**
 * Takes a note back out of the caller's trash and, when it was a track's
 * lyrics, links it again if the track still wants it and the caller may still
 * edit there. Otherwise it is a note in a notebook: its author's, or the
 * caller's own when it has none.
 */
export async function restoreNote(
  noteId: number,
  userId: string
): Promise<{ note: NoteDetail; link: NoteLink | null; linkLost: boolean }> {
  const [entry] = await withTrash((tx) =>
    tx
      .select({ links: trash.links })
      .from(trash)
      .innerJoin(notes, eq(notes.id, trash.noteId))
      .where(and(eq(notes.id, noteId), inTrashOf(userId)))
  );
  if (!entry) throw new HTTPException(404);

  const { trackId } = entry.links;
  const link =
    trackId === undefined ? null : await linkStillOpen(trackId, userId);

  const restore = (to: NoteLink | null) =>
    withTrash(async (tx) => {
      const [found] = await tx
        .select({ row: notes, entryId: trash.id })
        .from(trash)
        .innerJoin(notes, eq(notes.id, trash.noteId))
        .where(and(eq(notes.id, noteId), inTrashOf(userId)))
        .for("update");
      if (!found) throw new HTTPException(404);
      const { row, entryId } = found;

      const authorId = row.authorId ?? (to ? null : userId);
      const envelope = rewrap(
        notesMasterKeys,
        row,
        scopeFor(authorId, to?.projectId ?? null)
      );
      await tx
        .update(notes)
        .set({
          authorId,
          trackId: to?.trackId ?? null,
          ...envelope,
          updatedAt: sql`${notes.updatedAt}`,
        })
        .where(eq(notes.id, noteId));
      await tx.delete(trash).where(eq(trash.id, entryId));
    });

  let restoredTo = link;
  try {
    await restore(link);
  } catch (error) {
    // Other lyrics took the track in the moment since it was looked at.
    if (link === null || !isUniqueViolation(error)) throw error;
    restoredTo = null;
    await restore(null);
  }

  return {
    note: await getNote(noteId, userId),
    link: restoredTo,
    linkLost: trackId !== undefined && restoredTo === null,
  };
}

/** The link back to `trackId`, or null when it has other lyrics or is out of the user's reach. */
async function linkStillOpen(
  trackId: number,
  userId: string
): Promise<NoteLink | null> {
  const [track] = await db
    .select({ projectId: tracks.projectId })
    .from(tracks)
    .where(eq(tracks.id, trackId));
  if (!track || (await noteIdForTrack(trackId)) !== null) return null;
  const { projectId } = track;
  return (await isMemberAtLeast(userId, projectId, "editor"))
    ? { projectId, trackId }
    : null;
}

/** Deletes a note in the caller's trash for good. */
export async function purgeNote(noteId: number, userId: string): Promise<void> {
  await withTrash(async (tx) => {
    const [found] = await tx
      .select({ id: notes.id })
      .from(trash)
      .innerJoin(notes, eq(notes.id, trash.noteId))
      .where(and(eq(notes.id, noteId), inTrashOf(userId)))
      .for("update");
    if (!found) throw new HTTPException(404);
    await tx.delete(notes).where(eq(notes.id, found.id));
  });
}

/** Deletes for good every note that has been in a trash since before `before`. */
export function purgeNotesTrashedBefore(before: Date): Promise<number> {
  return withTrash(async (tx) => {
    const due = await tx
      .select({ id: trash.noteId })
      .from(trash)
      .where(and(isNotNull(trash.noteId), lt(trash.trashedAt, before)))
      .for("update");
    const gone = await tx
      .delete(notes)
      .where(
        inArray(
          notes.id,
          due.flatMap((row) => row.id ?? [])
        )
      )
      .returning({ id: notes.id });
    return gone.length;
  });
}
