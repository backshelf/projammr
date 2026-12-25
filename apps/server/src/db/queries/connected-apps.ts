import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "../index.js";
import {
  oauthAccessTokens,
  oauthClients,
  oauthConsents,
  oauthRefreshTokens,
} from "../schema/oauth.js";

/** An app an account has let in through the consent page, as its holder reads it. */
const connectedAppSchema = z.object({
  clientId: z.string(),
  /** What the app calls itself; null for one that registered no name. */
  name: z.string().nullable(),
  scopes: z.array(z.string()),
  connectedAt: z.date(),
  /**
   * When it last asked for a token: a refresh, or the consent itself. A call
   * with a token it already holds is not recorded, so this can trail its last
   * use by an access token's lifetime.
   */
  lastSignInAt: z.date(),
});

export const connectedAppsSchema = z.object({
  /** Whether this instance lets apps connect at all. */
  enabled: z.boolean(),
  apps: z.array(connectedAppSchema),
});

type ConnectedApp = z.infer<typeof connectedAppSchema>;

/** The apps an account has consented to, the latest to sign in first. */
export async function listConnectedApps(
  userId: string
): Promise<ConnectedApp[]> {
  const lastSignInAt =
    sql<Date>`greatest(${oauthConsents.updatedAt}, max(${oauthRefreshTokens.createdAt}))`
      .mapWith(oauthConsents.updatedAt)
      .as("last_sign_in_at");

  return db
    .select({
      clientId: oauthConsents.clientId,
      name: oauthClients.name,
      scopes: oauthConsents.scopes,
      connectedAt: oauthConsents.createdAt,
      lastSignInAt,
    })
    .from(oauthConsents)
    .innerJoin(oauthClients, eq(oauthClients.clientId, oauthConsents.clientId))
    .leftJoin(
      oauthRefreshTokens,
      and(
        eq(oauthRefreshTokens.clientId, oauthConsents.clientId),
        eq(oauthRefreshTokens.userId, oauthConsents.userId)
      )
    )
    .where(eq(oauthConsents.userId, userId))
    .groupBy(oauthConsents.id, oauthClients.id)
    .orderBy(desc(lastSignInAt), oauthConsents.id);
}

/**
 * Takes back what an account let an app do: its consent and every token it
 * holds. Access tokens are signed rather than looked up, so `hasAppAccess` is
 * what turns away one that has not expired. Answers whether there was a
 * consent to take back.
 */
export async function disconnectApp(
  userId: string,
  clientId: string
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const removed = await tx
      .delete(oauthConsents)
      .where(
        and(
          eq(oauthConsents.userId, userId),
          eq(oauthConsents.clientId, clientId)
        )
      )
      .returning({ id: oauthConsents.id });
    for (const tokens of [oauthAccessTokens, oauthRefreshTokens]) {
      await tx
        .delete(tokens)
        .where(and(eq(tokens.userId, userId), eq(tokens.clientId, clientId)));
    }
    return removed.length > 0;
  });
}

/**
 * Whether an app may still act for an account: the account's consent stands,
 * or the app is one that never needed it.
 */
export async function hasAppAccess(
  userId: string,
  clientId: string
): Promise<boolean> {
  const [client] = await db
    .select({
      skipConsent: oauthClients.skipConsent,
      consentId: oauthConsents.id,
    })
    .from(oauthClients)
    .leftJoin(
      oauthConsents,
      and(
        eq(oauthConsents.clientId, oauthClients.clientId),
        eq(oauthConsents.userId, userId)
      )
    )
    .where(eq(oauthClients.clientId, clientId))
    .limit(1);
  return (
    client !== undefined &&
    (client.skipConsent === true || client.consentId !== null)
  );
}
