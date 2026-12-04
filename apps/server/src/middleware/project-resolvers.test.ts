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
import {
  resolveAssetRoute,
  resolveEntityRoute,
  resolveImageRoute,
  resolveInviteRoute,
  resolveSettingsRoute,
  resolveStatusRoute,
} from "./project-resolvers.js";
import { jsonErrorHandler } from "../lib/http.js";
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

describe("fail-closed non-numeric path segments", () => {
  it("rejects unknown static GET paths with 400 before the handler runs", async () => {
    requireProject();

    const mounts: Array<[string, ProjectIdResolver]> = [
      ["/projects", resolveEntityRoute(ENTITIES.project)],
      ["/collections", resolveEntityRoute(ENTITIES.collection)],
      ["/tracks", resolveEntityRoute(ENTITIES.track)],
      ["/sessions", resolveEntityRoute(ENTITIES.session)],
      ["/statuses", resolveStatusRoute],
      ["/assets", resolveAssetRoute],
      ["/images", resolveImageRoute],
    ];

    for (const [mount, resolver] of mounts) {
      let handlerRan = false;
      const root = new Hono<{ Variables: AuthType }>({ strict: false });
      root.use("*", resolveSession);
      const probe = root.basePath(baseUrl);
      probe.use(`${mount}/*`, authenticated);
      probe.use(`${mount}/*`, authorizeProject(resolver));
      probe.get(`${mount}/unknown-static`, (c) => {
        handlerRan = true;
        return c.json({ leaked: true });
      });
      root.onError(jsonErrorHandler);

      const res = await root.request(`${baseUrl}${mount}/unknown-static`, {
        headers: { Cookie: outsider.cookie },
      });
      expect(res.status, `GET ${mount}/unknown-static`).toBe(400);
      expect(handlerRan, `handler must not run for ${mount}`).toBe(false);
    }
  });

  it("400s unknown non-numeric segments and 404s bare reads on the real app", async () => {
    requireProject();

    for (const mount of [
      "/projects",
      "/collections",
      "/tracks",
      "/sessions",
      "/statuses",
      "/assets",
      "/images",
    ]) {
      expect(
        (await request("outsider", `${mount}/unknown-static`)).status,
        `GET ${mount}/unknown-static`
      ).toBe(400);
      expect((await request("outsider", mount)).status, `GET ${mount}`).toBe(
        404
      );
    }
  });

  it("still allows explicitly listed unscoped static routes and refuses malformed settings/invite paths", async () => {
    requireProject();

    expect((await request("outsider", "/settings")).status).toBe(200);
    expect((await request("outsider", "/settings/effective")).status).toBe(200);
    expect((await request("outsider", "/settings/audit")).status).toBe(400);

    let auditHandlerRan = false;
    const settingsRoot = new Hono<{ Variables: AuthType }>({ strict: false });
    settingsRoot.use("*", resolveSession);
    const settingsProbe = settingsRoot.basePath(baseUrl);
    settingsProbe.use("/settings/*", authenticated);
    settingsProbe.use("/settings/*", authorizeProject(resolveSettingsRoute));
    settingsProbe.get("/settings/audit", (c) => {
      auditHandlerRan = true;
      return c.json({ leaked: true });
    });
    settingsRoot.onError(jsonErrorHandler);

    const missingScope = await settingsRoot.request(
      `${baseUrl}/settings/audit`,
      { headers: { Cookie: outsider.cookie } }
    );
    expect(missingScope.status).toBe(400);
    expect(auditHandlerRan).toBe(false);

    let acceptPostRan = false;
    let acceptGetRan = false;
    const inviteRoot = new Hono<{ Variables: AuthType }>({ strict: false });
    inviteRoot.use("*", resolveSession);
    const inviteProbe = inviteRoot.basePath(baseUrl);
    inviteProbe.use("/invites/*", authenticated);
    inviteProbe.use(
      "/invites/*",
      authorizeProject(resolveInviteRoute, { default: "admin" })
    );
    inviteProbe.post("/invites/:token/accept", (c) => {
      acceptPostRan = true;
      return c.json({ ok: true });
    });
    inviteProbe.get("/invites/:token/accept", (c) => {
      acceptGetRan = true;
      return c.json({ leaked: true });
    });
    inviteRoot.onError(jsonErrorHandler);

    const acceptPost = await inviteRoot.request(
      `${baseUrl}/invites/nonexistent-token/accept`,
      { method: "POST", headers: { Cookie: outsider.cookie } }
    );
    expect(acceptPost.status).toBe(200);
    expect(acceptPostRan).toBe(true);

    const acceptGet = await inviteRoot.request(
      `${baseUrl}/invites/nonexistent-token/accept`,
      { method: "GET", headers: { Cookie: outsider.cookie } }
    );
    expect(acceptGet.status).toBe(404);
    expect(acceptGetRan).toBe(false);
  });
});
