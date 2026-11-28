import { describe, expect, it } from "bun:test";
import { eq } from "drizzle-orm";
import { db } from "../db/index.js";
import { users } from "../db/schema/auth.js";
import { setupSuite, signUpAndSignIn } from "../test/fixtures.js";
import { actorFrom, authInfoFor, loadActor } from "./actor.js";

const { owner, requireProject } = setupSuite("MCP actor");

describe("loadActor", () => {
  it("loads the user row and drops ungranted scope claims", async () => {
    requireProject();
    const actor = await loadActor({ sub: owner.userId, scope: "read admin" });
    expect(actor.id).toBe(owner.userId);
    expect(actor.scopes).toEqual(new Set(["read"]));
  });

  it("rejects missing subjects, unknown users, and disabled accounts with 401", async () => {
    await expect(loadActor({})).rejects.toMatchObject({ status: 401 });
    await expect(
      loadActor({ sub: "no-such-user", scope: "read" })
    ).rejects.toMatchObject({ status: 401 });

    const disabled = await signUpAndSignIn("MCP disabled actor");
    await db
      .update(users)
      .set({ disabledAt: new Date() })
      .where(eq(users.id, disabled.userId));
    await expect(
      loadActor({ sub: disabled.userId, scope: "read write" })
    ).rejects.toMatchObject({ status: 401 });
  });
});

describe("authInfoFor / actorFrom", () => {
  it("round-trips the actor, falls back to azp for clientId, and throws when missing", async () => {
    requireProject();
    const actor = await loadActor({ sub: owner.userId, scope: "read" });
    const withAzp = authInfoFor(actor, { sub: owner.userId, azp: "c-2" }, "t");
    expect(withAzp.clientId).toBe("c-2");
    expect(actorFrom(withAzp)).toEqual(actor);

    expect(() =>
      actorFrom({ token: "t", clientId: "c", scopes: [] })
    ).toThrow();
  });
});
