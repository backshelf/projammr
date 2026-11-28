import { eq } from "drizzle-orm";
import { describe, expect, it } from "bun:test";
import { app } from "../app.js";
import { db } from "../db/index.js";
import { users } from "../db/schema/auth.js";
import {
  authUrl,
  baseUrl,
  cookieHeaders,
  extractSessionCookie,
  password,
  setupSuite,
  signUpAndSignIn,
  type Actor,
} from "../test/fixtures.js";

const suite = setupSuite("Me");
const { owner, request } = suite;

const asNewUser = async (name: string) => {
  const actor = await signUpAndSignIn(`Me ${name}`);
  return (path: string, init: RequestInit = {}) =>
    app.request(`${baseUrl}${path}`, {
      ...init,
      headers: cookieHeaders(actor.cookie),
    });
};

const asPromotedUser = async (name: string) => {
  const actor = await signUpAndSignIn(`Me ${name}`);
  await db
    .update(users)
    .set({ instanceRole: "admin" })
    .where(eq(users.id, actor.userId));

  const signInRes = await app.request(`${baseUrl}${authUrl}/sign-in/email`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: actor.email, password }),
  });
  const promoted: Actor = {
    ...actor,
    cookie: extractSessionCookie(signInRes),
  };

  return (path: string, init: RequestInit = {}) =>
    app.request(`${baseUrl}${path}`, {
      ...init,
      headers: cookieHeaders(promoted.cookie),
    });
};

describe("GET /me", () => {
  it("returns the signed-in user profile with accurate instanceRole and rejects anonymous callers", async () => {
    expect((await request("anonymous", "/me")).status).toBe(401);

    const res = await request("owner", "/me");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ id: owner.userId, email: owner.email });
    expect(Object.keys(body).sort()).toEqual([
      "email",
      "id",
      "image",
      "instanceRole",
      "name",
    ]);

    const plain = await asNewUser("PlainRole");
    expect((await (await plain("/me")).json()).instanceRole).toBe("user");

    const admin = await asPromotedUser("AdminRole");
    expect((await (await admin("/me")).json()).instanceRole).toBe("admin");
  });
});

describe("PATCH /me/email", () => {
  it("changes the email once the current password checks out", async () => {
    const requestAsMe = await asNewUser("EmailChanger");
    const newEmail = `changed-${Date.now()}@example.com`;

    const res = await requestAsMe("/me/email", {
      method: "PATCH",
      body: JSON.stringify({ newEmail, currentPassword: password }),
    });
    expect(res.status).toBe(200);
    expect((await res.json()).email).toBe(newEmail);
    expect((await (await requestAsMe("/me")).json()).email).toBe(newEmail);
  });

  it("rejects anonymous callers, wrong passwords, same email, and emails taken by another account", async () => {
    expect(
      (
        await request("anonymous", "/me/email", {
          method: "PATCH",
          body: JSON.stringify({
            newEmail: `anon-${Date.now()}@example.com`,
            currentPassword: password,
          }),
        })
      ).status
    ).toBe(401);

    const requestAsMe = await asNewUser("EmailGuards");
    const currentEmail = (await (await requestAsMe("/me")).json())
      .email as string;
    const other = await signUpAndSignIn("Me Claimed");

    expect(
      (
        await requestAsMe("/me/email", {
          method: "PATCH",
          body: JSON.stringify({
            newEmail: `wrong-password-${Date.now()}@example.com`,
            currentPassword: "not-the-password",
          }),
        })
      ).status
    ).toBe(400);

    expect(
      (
        await requestAsMe("/me/email", {
          method: "PATCH",
          body: JSON.stringify({
            newEmail: currentEmail,
            currentPassword: password,
          }),
        })
      ).status
    ).toBe(400);

    expect(
      (
        await requestAsMe("/me/email", {
          method: "PATCH",
          body: JSON.stringify({
            newEmail: other.email,
            currentPassword: password,
          }),
        })
      ).status
    ).toBe(409);
  });

  it("throttles repeated password guesses", async () => {
    const requestAsMe = await asNewUser("Guesser");
    const guess = (n: number) =>
      requestAsMe("/me/email", {
        method: "PATCH",
        body: JSON.stringify({
          newEmail: `guess-${n}-${Date.now()}@example.com`,
          currentPassword: "not-the-password",
        }),
      });

    for (let n = 0; n < 5; n++) {
      expect((await guess(n)).status).toBe(400);
    }
    expect((await guess(5)).status).toBe(429);
  });
});
