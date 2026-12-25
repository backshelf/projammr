import { eq, sql } from "drizzle-orm";
import { db } from "../index.js";
import { authSessions, users } from "../schema/auth.js";
import { oauthAccessTokens, oauthRefreshTokens } from "../schema/oauth.js";

/** The pool, or a transaction on it. */
type Executor = Pick<typeof db, "delete">;

/**
 * Deletes every auth session and OAuth token an account holds, signing it out
 * everywhere (browser, dit, and MCP/OAuth clients). Better Auth's cookie cache
 * means a session it has already minted a cached copy of keeps resolving until
 * that copy expires (`session.cookieCache.maxAge`), so this is what ends the
 * session everywhere the cache is not in play — and what makes the next cache
 * miss or token refresh land on nothing.
 */
export async function revokeUserSessions(
  userId: string,
  executor: Executor = db
): Promise<number> {
  const removed = await executor
    .delete(authSessions)
    .where(eq(authSessions.userId, userId))
    .returning({ id: authSessions.id });
  await executor
    .delete(oauthAccessTokens)
    .where(eq(oauthAccessTokens.userId, userId));
  await executor
    .delete(oauthRefreshTokens)
    .where(eq(oauthRefreshTokens.userId, userId));
  return removed.length;
}

/**
 * Notes on the account that a session of theirs was just opened or refreshed.
 * `updatedAt` stays put: the session cookie's version is made from it, and
 * being seen is not a change to the account.
 */
export async function markSeen(userId: string): Promise<void> {
  await db
    .update(users)
    .set({ lastSeenAt: new Date(), updatedAt: sql`${users.updatedAt}` })
    .where(eq(users.id, userId));
}
