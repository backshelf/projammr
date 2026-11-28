import { eq } from "drizzle-orm";
import { describe, expect, it } from "bun:test";
import { db } from "../db/index.js";
import { statuses } from "../db/schema/statuses.js";
import { setupSuite } from "../test/fixtures.js";

const suite = setupSuite("Statuses");
const {
  requireProject,
  request,
  expectAccess,
  mkStatus,
  throwawayProject,
  uniqueStatusName,
} = suite;

describe("statuses", () => {
  it("400s a create with no projectId and 404s one naming another project's id", async () => {
    requireProject();

    const noProject = await request("owner", "/statuses", {
      method: "POST",
      body: JSON.stringify({
        name: uniqueStatusName("No Project"),
        percentage: 10,
      }),
    });
    expect(noProject.status).toBe(400);

    const other = await throwawayProject();
    const foreignProject = await request("owner", "/statuses", {
      method: "POST",
      body: JSON.stringify({
        name: uniqueStatusName("Foreign Project"),
        percentage: 10,
        projectId: other.id,
      }),
    });
    expect(foreignProject.status).toBe(404);
  });

  it("scopes status name uniqueness per project", async () => {
    requireProject();
    const name = uniqueStatusName("Shared Name");

    expect(
      (
        await request("owner", "/statuses", {
          method: "POST",
          body: JSON.stringify({
            name,
            percentage: 20,
            projectId: suite.projectId,
          }),
        })
      ).status
    ).toBe(201);

    const otherRes = await request("owner", "/projects", {
      method: "POST",
      body: JSON.stringify({ name: `Second Project ${Date.now()}`, links: [] }),
    });
    const otherProjectId = (await otherRes.json()).id as number;

    try {
      expect(
        (
          await request("owner", "/statuses", {
            method: "POST",
            body: JSON.stringify({
              name,
              percentage: 20,
              projectId: otherProjectId,
            }),
          })
        ).status
      ).toBe(201);

      expect(
        (
          await request("owner", "/statuses", {
            method: "POST",
            body: JSON.stringify({
              name,
              percentage: 30,
              projectId: suite.projectId,
            }),
          })
        ).status
      ).toBe(500);
    } finally {
      await request("owner", `/projects/${otherProjectId}`, {
        method: "DELETE",
      });
    }
  });

  it("creates, lists with globals, updates, and deletes a project status", async () => {
    requireProject();
    const name = uniqueStatusName("In Progress");
    const created = await request("owner", "/statuses", {
      method: "POST",
      body: JSON.stringify({
        name,
        percentage: 50,
        description: "Halfway",
        colourHex: "#ff8800",
        projectId: suite.projectId,
      }),
    });
    expect(created.status).toBe(201);
    const status = await created.json();

    const rows = (await (
      await request("viewer", `/projects/${suite.projectId}/statuses`)
    ).json()) as { id: number; projectId: number | null }[];
    expect(rows.some((r) => r.id === status.id)).toBe(true);
    expect(rows.some((r) => r.projectId === null)).toBe(true);

    const updated = await request("owner", `/statuses/${status.id}`, {
      method: "PATCH",
      body: JSON.stringify({
        name: uniqueStatusName("Nearly Done"),
        percentage: 90,
      }),
    });
    expect(updated.status).toBe(200);
    expect((await updated.json()).percentage).toBe(90);

    expect(
      (await request("owner", `/statuses/${status.id}`, { method: "DELETE" }))
        .status
    ).toBe(204);
  });

  it("reads project statuses for members only (404 outsider, 401 anon) and global statuses for any signed-in user", async () => {
    requireProject();
    const status = await mkStatus("Readable Status", 45);

    expect((await request("viewer", `/statuses/${status.id}`)).status).toBe(
      200
    );
    expect((await request("outsider", `/statuses/${status.id}`)).status).toBe(
      404
    );
    expect((await request("anonymous", `/statuses/${status.id}`)).status).toBe(
      401
    );

    const [global] = await db
      .insert(statuses)
      .values({ name: uniqueStatusName("Readable Global"), percentage: 15 })
      .returning();
    try {
      for (const caller of ["outsider", "viewer", "owner"] as const) {
        const res = await request(caller, `/statuses/${global!.id}`);
        expect(res.status, caller).toBe(200);
        expect((await res.json()).projectId, caller).toBeNull();
      }
      expect(
        (await request("anonymous", `/statuses/${global!.id}`)).status
      ).toBe(401);
      expect(
        (
          await request("owner", `/statuses/${global!.id}`, {
            method: "DELETE",
          })
        ).status
      ).toBe(403);
    } finally {
      await db.delete(statuses).where(eq(statuses.id, global!.id));
    }
  });

  it("400s malformed ids and 404s missing or bare status reads", async () => {
    requireProject();
    expect((await request("owner", "/statuses/not-a-number")).status).toBe(400);
    expect((await request("owner", "/statuses")).status).toBe(404);
    expect((await request("owner", "/statuses/98765432")).status).toBe(404);
    expect(
      (await request("owner", "/statuses/98765432", { method: "DELETE" }))
        .status
    ).toBe(404);
  });

  it("gates status writes by role", async () => {
    requireProject();
    const status = await mkStatus("Gated Status", 60);

    await expectAccess(
      "POST",
      "/statuses",
      { viewer: 403, editor: 201 },
      {
        name: uniqueStatusName("Editor Status"),
        percentage: 10,
        projectId: suite.projectId,
      }
    );
    await expectAccess(
      "PATCH",
      `/statuses/${status.id}`,
      { viewer: 403, editor: 200 },
      { name: uniqueStatusName("Editor Renamed Status") }
    );
    await expectAccess("DELETE", `/statuses/${status.id}`, {
      viewer: 403,
      editor: 204,
    });
  });
});
