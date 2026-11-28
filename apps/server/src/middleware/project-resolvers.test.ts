import { Hono } from "hono";
import pg from "pg";
import { eq } from "drizzle-orm";
import { describe, expect, it, spyOn } from "bun:test";
import type { AuthType } from "../auth.js";

import { db } from "../db/index.js";
import { users } from "../db/schema/auth.js";
import { ENTITIES } from "../entities/index.js";
import {
  baseUrl,
  setupSuite,
  signUpAndSignIn,
  type Actor,
} from "../test/fixtures.js";
import { authenticated } from "./authenticated.js";
import {
  authorizeProject,
  type ProjectIdResolver,
} from "./authorize-project.js";
import { resolveEntityRoute } from "./project-resolvers.js";
import { resolveSession } from "./session.js";

const suite = setupSuite("Resolvers");
const {
  editor,
  outsider,
  requireProject,
  request,
  requestAs,
  seedMember,
  uploadAvatar,
} = suite;

// @ts-expect-error — "skip" is not a `Scope`; a resolver may no longer return it.
const _legacySkipResolver: ProjectIdResolver = () => "skip";
void _legacySkipResolver;

describe("project context", () => {
  it("hands the gated project and caller role to the route and hides the project from outsiders", async () => {
    requireProject();

    const root = new Hono<{ Variables: AuthType }>({ strict: false });
    root.use("*", resolveSession);
    const probe = root.basePath(baseUrl);
    probe.use("/projects/*", authenticated);
    probe.use(
      "/projects/*",
      authorizeProject(resolveEntityRoute(ENTITIES.project))
    );
    probe.get("/projects/:id", (c) =>
      c.json({ projectId: c.get("projectId"), role: c.get("role") })
    );

    const asEditor = await root.request(
      `${baseUrl}/projects/${suite.projectId}`,
      { headers: { Cookie: editor.cookie } }
    );
    expect(asEditor.status).toBe(200);
    expect(await asEditor.json()).toEqual({
      projectId: suite.projectId,
      role: "editor",
    });

    const asOutsider = await root.request(
      `${baseUrl}/projects/${suite.projectId}`,
      { headers: { Cookie: outsider.cookie } }
    );
    expect(asOutsider.status).toBe(404);
  });

  it("looks the caller's membership up once for a request that reports their role", async () => {
    requireProject();

    const querySpy = spyOn(pg.Pool.prototype, "query");
    querySpy.mockClear();

    const res = await request("viewer", `/projects/${suite.projectId}`);
    expect(res.status).toBe(200);
    expect((await res.json()).role).toBe("viewer");

    const membershipLookups = querySpy.mock.calls.filter(([statement]) => {
      const sql =
        typeof statement === "string"
          ? statement
          : ((statement as { text?: string }).text ?? "");
      return sql.includes('"members"');
    });
    expect(membershipLookups.length).toBe(1);

    querySpy.mockRestore();
  });
});

describe("resolveStatusRoute (instance scope)", () => {
  it("refuses every write to a seeded global status regardless of project or instance role", async () => {
    requireProject();

    const projectAdmin: Actor = await signUpAndSignIn("Status Resolver Admin");
    await seedMember(projectAdmin, "admin");
    const instanceAdmin: Actor = await signUpAndSignIn("Status Instance Admin");
    await db
      .update(users)
      .set({ instanceRole: "admin" })
      .where(eq(users.id, instanceAdmin.userId));

    expect(
      (
        await request("anonymous", "/statuses/1", {
          method: "PATCH",
          body: JSON.stringify({ name: "Renamed" }),
        })
      ).status
    ).toBe(401);

    for (const [label, send] of [
      [
        "viewer",
        (m: string) =>
          request("viewer", "/statuses/1", {
            method: m,
            body:
              m === "PATCH" ? JSON.stringify({ name: "Renamed" }) : undefined,
          }),
      ],
      [
        "editor",
        (m: string) =>
          request("editor", "/statuses/1", {
            method: m,
            body:
              m === "PATCH" ? JSON.stringify({ name: "Renamed" }) : undefined,
          }),
      ],
      [
        "outsider",
        (m: string) =>
          request("outsider", "/statuses/1", {
            method: m,
            body:
              m === "PATCH" ? JSON.stringify({ name: "Renamed" }) : undefined,
          }),
      ],
      [
        "project admin",
        (m: string) =>
          requestAs(projectAdmin, "/statuses/1", {
            method: m,
            body:
              m === "PATCH" ? JSON.stringify({ name: "Renamed" }) : undefined,
          }),
      ],
      [
        "instance admin",
        (m: string) =>
          requestAs(instanceAdmin, "/statuses/1", {
            method: m,
            body:
              m === "PATCH" ? JSON.stringify({ name: "Renamed" }) : undefined,
          }),
      ],
    ] as const) {
      const patched = await send("PATCH");
      expect(patched.status, `PATCH as ${label}`).toBe(403);
      expect((await patched.json()).error, `PATCH as ${label}`).toBe(
        "Cannot change global statuses"
      );

      const deleted = await send("DELETE");
      expect(deleted.status, `DELETE as ${label}`).toBe(403);
      expect((await deleted.json()).error, `DELETE as ${label}`).toBe(
        "Cannot delete global statuses"
      );
    }
  });
});

describe("resolveImageRoute (user scope)", () => {
  it("gates avatar reads and deletes strictly on the uploader, never project role", async () => {
    requireProject();

    const admin: Actor = await signUpAndSignIn("Image Resolver Admin");
    await seedMember(admin, "admin");
    const avatar = await uploadAvatar("resolver-avatar.jpeg");

    expect((await request("anonymous", `/images/${avatar.id}`)).status).toBe(
      401
    );
    expect(
      (await request("anonymous", `/images/${avatar.id}`, { method: "DELETE" }))
        .status
    ).toBe(401);

    for (const [label, read, del] of [
      [
        "viewer",
        () => request("viewer", `/images/${avatar.id}`),
        () => request("viewer", `/images/${avatar.id}`, { method: "DELETE" }),
      ],
      [
        "editor",
        () => request("editor", `/images/${avatar.id}`),
        () => request("editor", `/images/${avatar.id}`, { method: "DELETE" }),
      ],
      [
        "outsider",
        () => request("outsider", `/images/${avatar.id}`),
        () => request("outsider", `/images/${avatar.id}`, { method: "DELETE" }),
      ],
      [
        "project admin",
        () => requestAs(admin, `/images/${avatar.id}`),
        () => requestAs(admin, `/images/${avatar.id}`, { method: "DELETE" }),
      ],
    ] as const) {
      expect((await read()).status, `GET ${label}`).toBe(404);
      expect((await del()).status, `DELETE ${label}`).toBe(404);
    }

    expect((await request("owner", `/images/${avatar.id}`)).status).toBe(200);
    expect(
      (await request("owner", `/images/${avatar.id}`, { method: "DELETE" }))
        .status
    ).toBe(204);
  });
});
