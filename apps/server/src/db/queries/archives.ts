import { and, asc, eq, isNull, or, sql } from "drizzle-orm";
import { db } from "../index.js";
import { branches, commits, repos } from "../schema/repos.js";
import type { SampleRef } from "../schema/samples.js";
import { saves } from "../schema/saves.js";
import { sessions } from "../schema/sessions.js";

/** The references of a save and nothing else; a save with none reports none. */
export async function saveSampleRefs(saveId: number): Promise<SampleRef[]> {
  const [row] = await db
    .select({ meta: saves.meta })
    .from(saves)
    .where(eq(saves.id, saveId));
  return row?.meta?.samples ?? [];
}

/** A repo's name, or undefined when there is no such repo. */
export async function repoName(repoId: number): Promise<string | undefined> {
  const [row] = await db
    .select({ name: repos.name })
    .from(repos)
    .where(eq(repos.id, repoId));
  return row?.name;
}

/**
 * Each set of the repo at the tip of its active `main` branch, falling back to
 * its active `currentBranchId` when `main` has no commit yet. Soft-deleted
 * branches are always skipped, and sets with no committed active branch are
 * omitted.
 */
export async function mainTips(repoId: number) {
  const rows = await db
    .select({
      sessionId: sessions.id,
      sessionName: sessions.name,
      daw: sessions.daw,
      saveId: saves.id,
      contentState: saves.contentState,
      committedAt: commits.committedAt,
    })
    .from(sessions)
    .innerJoin(
      branches,
      and(
        eq(branches.sessionId, sessions.id),
        isNull(branches.deletedAt),
        or(eq(branches.name, "main"), eq(branches.id, sessions.currentBranchId))
      )
    )
    .innerJoin(commits, eq(commits.id, branches.headCommitId))
    .innerJoin(saves, eq(saves.id, commits.saveId))
    .where(eq(sessions.repoId, repoId))
    .orderBy(asc(sessions.id), sql`(${branches.name} <> 'main')`);

  const bySession = new Map<number, (typeof rows)[number]>();
  for (const row of rows) {
    if (!bySession.has(row.sessionId)) {
      bySession.set(row.sessionId, row);
    }
  }
  return [...bySession.values()];
}
