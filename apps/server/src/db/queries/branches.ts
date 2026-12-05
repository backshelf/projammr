import { and, asc, desc, eq, isNull, ne, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { db, type Tx } from "../index.js";
import { branches, commits } from "../schema/repos.js";
import { saves } from "../schema/saves.js";
import { sessions } from "../schema/sessions.js";
import { isUniqueViolation } from "../unique-violation.js";

/**
 * A dit branch's name as a push states it. Enforces the same 1-64 char,
 * character-set, dot/space boundary, and Windows reserved-name rules as
 * `renameBranchBodySchema`, and rejects non-lowercase variants of `"main"`.
 */
export const branchNameSchema = z
  .string()
  .refine(isValidBranchName, "Invalid branch name")
  .refine(
    (name) => name === "main" || !isMainBranch(name),
    'Reserved branch name must be lowercase "main"'
  );

const BRANCH_NAME_MAX = 64;
const ALLOWED_BRANCH_CHARS = /^[\p{L}\p{N} ._-]+$/u;
const WINDOWS_RESERVED_NAMES = new Set([
  "CON",
  "PRN",
  "AUX",
  "NUL",
  "COM1",
  "COM2",
  "COM3",
  "COM4",
  "COM5",
  "COM6",
  "COM7",
  "COM8",
  "COM9",
  "COM\u00b9",
  "COM\u00b2",
  "COM\u00b3",
  "LPT1",
  "LPT2",
  "LPT3",
  "LPT4",
  "LPT5",
  "LPT6",
  "LPT7",
  "LPT8",
  "LPT9",
  "LPT\u00b9",
  "LPT\u00b2",
  "LPT\u00b3",
]);

/** Whether `name` names the reserved `main` branch in any casing. */
function isMainBranch(name: string): boolean {
  return name.toLowerCase() === "main";
}

/**
 * Matches `dit-core`'s `check_branch_name`: 1-64 Unicode letters/digits/space/
 * `-`/`_`/`.`, not starting or ending with `.` or space, and not a Windows
 * reserved device name on the trimmed stem before the first `.`.
 */
function isValidBranchName(name: string): boolean {
  const length = [...name].length;
  if (length < 1 || length > BRANCH_NAME_MAX) return false;
  if (
    name.startsWith(".") ||
    name.endsWith(".") ||
    name.startsWith(" ") ||
    name.endsWith(" ")
  ) {
    return false;
  }
  if (!ALLOWED_BRANCH_CHARS.test(name)) return false;
  const stem = (name.split(".")[0] ?? "").trim().toUpperCase();
  return !WINDOWS_RESERVED_NAMES.has(stem);
}

export const renameBranchBodySchema = z.object({
  name: z
    .string()
    .refine(isValidBranchName, "Invalid branch name")
    .refine((name) => !isMainBranch(name), 'Cannot rename a branch to "main"'),
});

export const renamedBranchSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  headCommitHash: z.string().nullable(),
});

export type RenamedBranch = z.infer<typeof renamedBranchSchema>;

/** The active branch of the session called `name`, made if none is active. */
export async function branchIdOf(
  tx: Tx,
  sessionId: number,
  name: string
): Promise<number> {
  const [created] = await tx
    .insert(branches)
    .values({ sessionId, name })
    .onConflictDoNothing()
    .returning({ id: branches.id });
  if (created) return created.id;

  const [existing] = await tx
    .select({ id: branches.id })
    .from(branches)
    .where(
      and(
        eq(branches.sessionId, sessionId),
        sql`lower(${branches.name}) = lower(${name})`,
        isNull(branches.deletedAt)
      )
    );
  return existing!.id;
}

/**
 * Picks the session's current branch among its remaining active branches:
 * newest save on an active branch, else active `main`, else the oldest
 * remaining active branch, else null.
 */
async function newestActiveBranchId(
  tx: Tx,
  sessionId: number
): Promise<number | null> {
  const [fromSave] = await tx
    .select({ branchId: saves.branchId })
    .from(saves)
    .innerJoin(branches, eq(branches.id, saves.branchId))
    .where(and(eq(saves.sessionId, sessionId), isNull(branches.deletedAt)))
    .orderBy(desc(saves.fileUpdatedAt), desc(saves.machineName))
    .limit(1);
  if (fromSave?.branchId != null) return fromSave.branchId;

  const [fallback] = await tx
    .select({ id: branches.id })
    .from(branches)
    .where(and(eq(branches.sessionId, sessionId), isNull(branches.deletedAt)))
    .orderBy(sql`(${branches.name} <> 'main')`, asc(branches.id))
    .limit(1);
  return fallback?.id ?? null;
}

/**
 * Renames an active branch of `sessionId`. Refuses `main` (source or target)
 * and invalid names with 400, active-name collisions (case-insensitive across
 * distinct branches) with 409, and missing active branches with 404.
 */
export async function renameBranch(
  sessionId: number,
  currentName: string,
  newName: string
): Promise<RenamedBranch> {
  if (isMainBranch(currentName)) {
    throw new HTTPException(400, { message: 'Cannot rename "main" branch' });
  }
  if (!isValidBranchName(newName) || isMainBranch(newName)) {
    throw new HTTPException(400, { message: "Invalid branch name" });
  }

  try {
    return await db.transaction(async (tx) => {
      // Lock the session row so concurrent renames on sibling branches serialize.
      await tx
        .select({ id: sessions.id })
        .from(sessions)
        .where(eq(sessions.id, sessionId))
        .for("update");

      const [branch] = await tx
        .select({
          id: branches.id,
          name: branches.name,
          headCommitId: branches.headCommitId,
        })
        .from(branches)
        .where(
          and(
            eq(branches.sessionId, sessionId),
            eq(branches.name, currentName),
            isNull(branches.deletedAt)
          )
        )
        .for("update");
      if (!branch) {
        throw new HTTPException(404, { message: "Branch not found" });
      }

      const [collision] = await tx
        .select({ id: branches.id })
        .from(branches)
        .where(
          and(
            eq(branches.sessionId, sessionId),
            isNull(branches.deletedAt),
            ne(branches.id, branch.id),
            sql`lower(${branches.name}) = lower(${newName})`
          )
        )
        .limit(1);
      if (collision) {
        throw new HTTPException(409, {
          message: `Branch "${newName}" already exists`,
        });
      }

      if (branch.name !== newName) {
        await tx
          .update(branches)
          .set({ name: newName })
          .where(eq(branches.id, branch.id));
      }

      let headCommitHash: string | null = null;
      if (branch.headCommitId != null) {
        const [head] = await tx
          .select({ hash: commits.hash })
          .from(commits)
          .where(eq(commits.id, branch.headCommitId));
        headCommitHash = head?.hash ?? null;
      }

      return { id: branch.id, name: newName, headCommitHash };
    });
  } catch (error) {
    if (isUniqueViolation(error, "branch_session_name")) {
      throw new HTTPException(409, {
        message: `Branch "${newName}" already exists`,
      });
    }
    throw error;
  }
}

/**
 * Soft-deletes an active branch of `sessionId` by setting `deletedAt = now()`.
 * Refuses `main` with 400 and missing/already-deleted branches with 404.
 * Commits, saves and time segments stay intact; if the deleted branch was the
 * session's current branch, `sessions.currentBranchId` is recalculated.
 */
export async function deleteBranch(
  sessionId: number,
  branchName: string
): Promise<void> {
  if (isMainBranch(branchName)) {
    throw new HTTPException(400, { message: 'Cannot delete "main" branch' });
  }

  await db.transaction(async (tx) => {
    const [branch] = await tx
      .select({ id: branches.id })
      .from(branches)
      .where(
        and(
          eq(branches.sessionId, sessionId),
          eq(branches.name, branchName),
          isNull(branches.deletedAt)
        )
      )
      .for("update");
    if (!branch) {
      throw new HTTPException(404, { message: "Branch not found" });
    }

    await tx
      .update(branches)
      .set({ deletedAt: new Date() })
      .where(eq(branches.id, branch.id));

    const [session] = await tx
      .select({ currentBranchId: sessions.currentBranchId })
      .from(sessions)
      .where(eq(sessions.id, sessionId))
      .for("update");
    if (session?.currentBranchId === branch.id) {
      const nextBranchId = await newestActiveBranchId(tx, sessionId);
      await tx
        .update(sessions)
        .set({ currentBranchId: nextBranchId })
        .where(eq(sessions.id, sessionId));
    }
  });
}
