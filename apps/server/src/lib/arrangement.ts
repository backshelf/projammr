import type { Arrangement } from "@workspace/session-diff/arrangement";
import { and, desc, eq, isNull, or, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { db } from "../db/index.js";
import { resolveSaveState } from "../db/queries/commits.js";
import { branches } from "../db/schema/repos.js";
import { saves } from "../db/schema/saves.js";
import { sessions } from "../db/schema/sessions.js";
import { arrangementOfSave, isSupportedDaw } from "./dit.js";
import { errorFields, log } from "./log.js";
import { LruCache } from "./lru.js";
import { toDitSetMeta } from "./save-diff.js";

const logger = log("arrangement");

const arrangementSchema = z.object({
  lengthBeats: z.number(),
  beatsPerBar: z.number(),
  timeSignature: z.string().optional(),
  tempo: z.string().optional(),
  tempoChanges: z.boolean(),
  locators: z.array(z.object({ beat: z.number(), name: z.string() })),
  tracks: z.array(
    z.object({
      id: z.number().int().optional(),
      name: z.string(),
      kind: z.enum(["audio", "midi", "return", "group", "master", "other"]),
      color: z.string().optional(),
      groupId: z.number().int().optional(),
      clips: z.array(
        z.object({
          start: z.number(),
          end: z.number(),
          name: z.string().optional(),
          color: z.string().optional(),
          muted: z.boolean().optional(),
        })
      ),
    })
  ),
  truncated: z.boolean(),
});

// Compile-time check that the wire schema matches the type the map draws.
type AssertExact<A, B> = [A] extends [B]
  ? [B] extends [A]
    ? true
    : never
  : never;
type _ArrangementSchemaMatchesContract = AssertExact<
  z.infer<typeof arrangementSchema>,
  Arrangement
>;
void (undefined as unknown as _ArrangementSchemaMatchesContract);

const drawnSave = {
  saveId: z.number().int(),
  savedAt: z.date(),
};

/** Response body for `GET /sessions/:id/arrangement`. */
export const arrangementResponseSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("ok"),
    ...drawnSave,
    /** The set has been saved since the save drawn. */
    newerSaves: z.boolean(),
    arrangement: arrangementSchema,
    /** The set's clip count, given when none of them is in the Arrangement. */
    sessionClips: z.number().int().optional(),
  }),
  /** There is no save whose content the server holds. */
  z.object({ status: z.literal("no_content") }),
  z.object({ status: z.literal("unsupported_daw"), ...drawnSave }),
  /** A save dit could not read, stored as its file's bytes alone. */
  z.object({ status: z.literal("raw"), ...drawnSave }),
  z.object({ status: z.literal("unavailable"), ...drawnSave }),
]);

export type ArrangementResponse = z.infer<typeof arrangementResponseSchema>;

const CACHE_CAPACITY = 32;
const cache = new LruCache<number, Arrangement>(CACHE_CAPACITY);

/** Clears the process-wide arrangement cache (used by tests). */
export function clearArrangementCache(): void {
  cache.clear();
}

/** The set's active `main` branch, else its current one. */
async function mainBranchId(sessionId: number): Promise<number | undefined> {
  const [branch] = await db
    .select({ id: branches.id })
    .from(branches)
    .innerJoin(sessions, eq(sessions.id, branches.sessionId))
    .where(
      and(
        eq(branches.sessionId, sessionId),
        isNull(branches.deletedAt),
        or(eq(branches.name, "main"), eq(branches.id, sessions.currentBranchId))
      )
    )
    .orderBy(sql`(${branches.name} <> 'main')`)
    .limit(1);
  return branch?.id;
}

/**
 * The Arrangement of one of a session's saves: the one `ref` names
 * (`save:<id>` or `commit:<id>`), else the newest save of its main branch
 * whose content is stored. A reference outside the session answers 404.
 */
export async function sessionArrangement(
  sessionId: number,
  ref?: string
): Promise<ArrangementResponse> {
  const [named, branchId] = await Promise.all([
    ref === undefined ? null : resolveSaveState(sessionId, ref),
    mainBranchId(sessionId),
  ]);
  if (ref !== undefined && !named) {
    throw new HTTPException(404, { message: `${ref} not found` });
  }

  let wanted;
  if (named) wanted = eq(saves.id, named.saveId);
  else if (branchId !== undefined) {
    wanted = and(
      eq(saves.sessionId, sessionId),
      eq(saves.branchId, branchId),
      eq(saves.contentState, "stored")
    );
  } else return { status: "no_content" };

  const [save] = await db
    .select({
      id: saves.id,
      savedAt: saves.fileUpdatedAt,
      meta: saves.meta,
      tree: saves.tree,
      raw: saves.raw,
      unreadable: saves.unreadable,
      contentState: saves.contentState,
      daw: sessions.daw,
    })
    .from(saves)
    .innerJoin(sessions, eq(sessions.id, saves.sessionId))
    .where(wanted)
    .orderBy(desc(saves.fileUpdatedAt))
    .limit(1);
  if (!save || save.contentState !== "stored") return { status: "no_content" };

  const drawn = { saveId: save.id, savedAt: save.savedAt };
  if (save.raw !== null) return { status: "raw", ...drawn };
  if (!isSupportedDaw(save.daw)) return { status: "unsupported_daw", ...drawn };
  if (save.unreadable || save.tree === null) {
    return { status: "unavailable", ...drawn };
  }

  let arrangement = cache.get(save.id);
  if (!arrangement) {
    try {
      arrangement = await arrangementOfSave({
        daw: save.daw,
        saveId: save.id,
        tree: save.tree,
        meta: toDitSetMeta(save.meta),
      });
    } catch (error) {
      logger.warn("failed to read arrangement", {
        sessionId,
        saveId: save.id,
        ...errorFields(error),
      });
      return { status: "unavailable", ...drawn };
    }
    cache.set(save.id, arrangement);
  }

  // A save the scanner recorded has no branch, and is still the set saved.
  const [newest] = await db
    .select({ savedAt: saves.fileUpdatedAt })
    .from(saves)
    .where(
      and(
        eq(saves.sessionId, sessionId),
        branchId === undefined
          ? isNull(saves.branchId)
          : or(eq(saves.branchId, branchId), isNull(saves.branchId))
      )
    )
    .orderBy(desc(saves.fileUpdatedAt))
    .limit(1);

  const clips = save.meta?.structure?.clips;
  return {
    status: "ok",
    ...drawn,
    newerSaves: newest !== undefined && newest.savedAt > save.savedAt,
    arrangement,
    ...(clips && arrangement.tracks.every((track) => track.clips.length === 0)
      ? { sessionClips: clips.audio + clips.midi }
      : {}),
  };
}
