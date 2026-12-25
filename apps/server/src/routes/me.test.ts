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

describe("GET /me/search", () => {
  it("finds titles in the caller's other projects and says which", async () => {
    const here = suite.projectId;
    const post = async (path: string, body: object) => {
      const res = await request("owner", path, {
        method: "POST",
        body: JSON.stringify(body),
      });
      expect(res.status).toBe(201);
      return (await res.json()).id as number;
    };
    const there = await post("/projects", {
      name: "Search There",
      links: [],
    });
    await post("/tracks", { title: "Canopy", artists: [], projectId: here });
    const track = await post("/tracks", {
      title: "Canopy (Sketch)",
      artists: ["A"],
      projectId: there,
    });
    const collection = await post("/collections", {
      title: "Under Canopy",
      projectId: there,
    });

    const search = async (caller: "owner" | "outsider", query: string) => {
      const res = await request(caller, `/me/search?${query}`);
      expect(res.status).toBe(200);
      return (await res.json()) as {
        type: string;
        id: number;
        title: string;
        subtitle: string;
        archived: boolean;
      }[];
    };

    const hits = await search("owner", `q=canopy&except=${here}`);
    expect(hits.map(({ type, id }) => ({ type, id }))).toEqual([
      { type: "track", id: track },
      { type: "collection", id: collection },
    ]);
    expect(hits[0]?.subtitle).toBe("Search There");
    // What was put away comes after what was not, and says so.
    expect(
      (
        await request("owner", "/collections/bulk/archive", {
          method: "POST",
          body: JSON.stringify({
            projectId: there,
            selection: { ids: [collection] },
          }),
        })
      ).status
    ).toBeLessThan(300);
    await post("/tracks", {
      title: "Wide Canopy Blue",
      artists: [],
      projectId: there,
    });
    const flags = async () =>
      (await search("owner", `q=canopy&except=${here}`)).map((hit) => [
        hit.title,
        hit.archived,
      ]);
    expect(await flags()).toEqual([
      ["Canopy (Sketch)", false],
      ["Wide Canopy Blue", false],
      ["Under Canopy", true],
    ]);
    expect(
      (await request("owner", `/projects/${there}/archive`, { method: "POST" }))
        .status
    ).toBeLessThan(300);
    expect((await flags()).every(([, archived]) => archived)).toBe(true);
    expect(await search("outsider", "q=canopy")).toEqual([]);
    expect(await search("owner", "q=")).toEqual([]);

    const gone = await request("owner", `/projects/${there}`, {
      method: "DELETE",
    });
    expect(gone.status).toBe(204);
  });
});

describe("/me/pins", () => {
  const pinned = async (caller: "owner" | "viewer") => {
    const res = await request(caller, `/projects/${suite.projectId}/pins`);
    expect(res.status).toBe(200);
    return await res.json();
  };

  it("keeps each member's pins to themselves, in the order they were pinned", async () => {
    const track = await suite.mkTrack("Pinned Track");
    const collection = await suite.mkCollection("Pinned Collection");
    const put = (caller: "owner" | "viewer" | "outsider", path: string) =>
      request(caller, `/me/pins/${path}`, { method: "PUT" });

    expect((await put("viewer", `collection/${collection}`)).status).toBe(204);
    expect((await put("viewer", `track/${track}`)).status).toBe(204);
    expect((await put("viewer", `track/${track}`)).status).toBe(204);

    expect(await pinned("viewer")).toEqual([
      { kind: "collection", id: collection },
      { kind: "track", id: track },
    ]);
    expect(await pinned("owner")).toEqual([]);

    const remove = await request("viewer", `/me/pins/track/${track}`, {
      method: "DELETE",
    });
    expect(remove.status).toBe(204);
    expect(await pinned("viewer")).toEqual([
      { kind: "collection", id: collection },
    ]);
  });

  it("answers 404 for something the caller cannot see", async () => {
    const track = await suite.mkTrack("Hidden Track");
    const statusOf = async (caller: "outsider" | "owner", path: string) =>
      (await request(caller, `/me/pins/${path}`, { method: "PUT" })).status;

    expect(await statusOf("outsider", `track/${track}`)).toBe(404);
    expect(await statusOf("owner", "track/999999999")).toBe(404);
    expect(await statusOf("owner", "session/1")).toBe(400);
  });
});
