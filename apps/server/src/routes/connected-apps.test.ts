import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "bun:test";
import { db } from "../db/index.js";
import {
  oauthClients,
  oauthConsents,
  oauthRefreshTokens,
} from "../db/schema/oauth.js";
import { app } from "../app.js";
import {
  baseUrl,
  cookieHeaders,
  signUpAndSignIn,
  type Actor,
} from "../test/fixtures.js";
import {
  callTool,
  ensureMcpServerListening,
  mintMcpToken,
} from "../test/mcp.js";

const DAY = 24 * 60 * 60 * 1000;

const as = (actor: Actor, path: string, init: RequestInit = {}) =>
  app.request(`${baseUrl}${path}`, {
    ...init,
    headers: cookieHeaders(actor.cookie),
  });

type Listed = {
  enabled: boolean;
  apps: { clientId: string; name: string | null; lastSignInAt: string }[];
};
const appsOf = async (actor: Actor) =>
  (await (await as(actor, "/me/apps")).json()) as Listed;

/**
 * An app `actor` let in through the consent page, and a token it holds. The
 * test client skips the page, so its consent is written here and the client
 * made one that needs it.
 */
async function connect(actor: Actor) {
  const token = await mintMcpToken(actor, ["read"]);
  const [client] = await db
    .update(oauthClients)
    .set({ skipConsent: false })
    .where(eq(oauthClients.userId, actor.userId))
    .returning({ clientId: oauthClients.clientId });
  const clientId = client!.clientId;
  const at = new Date(Date.now() - 3 * DAY);
  await db.insert(oauthConsents).values({
    id: crypto.randomUUID(),
    clientId,
    userId: actor.userId,
    scopes: ["read"],
    createdAt: at,
    updatedAt: at,
  });
  return { token, clientId };
}

describe("/me/apps", () => {
  beforeAll(ensureMcpServerListening);

  it("lists the apps the caller let in, with when each last signed in, and no one else's", async () => {
    const actor = await signUpAndSignIn("Apps list");
    const other = await signUpAndSignIn("Apps other");
    expect(await appsOf(actor)).toEqual({ enabled: true, apps: [] });

    const { clientId } = await connect(actor);
    const refreshedAt = new Date(Date.now() - DAY);
    await db.insert(oauthRefreshTokens).values({
      id: crypto.randomUUID(),
      token: crypto.randomUUID(),
      clientId,
      userId: actor.userId,
      scopes: ["read"],
      createdAt: refreshedAt,
      expiresAt: new Date(Date.now() + DAY),
    });

    const { apps } = await appsOf(actor);
    expect(apps).toHaveLength(1);
    expect(apps[0]).toMatchObject({
      clientId,
      name: "MCP test client",
      scopes: ["read"],
      lastSignInAt: refreshedAt.toISOString(),
    });
    expect((await appsOf(other)).apps).toEqual([]);
  });

  it("turns a disconnected app away at once, though its token has not expired", async () => {
    const actor = await signUpAndSignIn("Apps disconnect");
    const other = await signUpAndSignIn("Apps bystander");
    const { token, clientId } = await connect(actor);
    await db.insert(oauthRefreshTokens).values({
      id: crypto.randomUUID(),
      token: crypto.randomUUID(),
      clientId,
      userId: actor.userId,
      scopes: ["read"],
      expiresAt: new Date(Date.now() + DAY),
    });
    expect((await callTool(token, "list_projects", {})).status).toBe(200);

    const path = `/me/apps/${encodeURIComponent(clientId)}`;
    expect((await as(other, path, { method: "DELETE" })).status).toBe(404);
    expect((await callTool(token, "list_projects", {})).status).toBe(200);

    expect((await as(actor, path, { method: "DELETE" })).status).toBe(204);
    expect((await callTool(token, "list_projects", {})).status).toBe(401);
    expect((await appsOf(actor)).apps).toEqual([]);
    expect(
      await db
        .select({ id: oauthRefreshTokens.id })
        .from(oauthRefreshTokens)
        .where(
          and(
            eq(oauthRefreshTokens.userId, actor.userId),
            eq(oauthRefreshTokens.clientId, clientId)
          )
        )
    ).toEqual([]);
    expect((await as(actor, path, { method: "DELETE" })).status).toBe(404);
  });
});
