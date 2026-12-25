import { eq, isNull } from "drizzle-orm";
import { describe, expect, it } from "bun:test";
import { db } from "../db/index.js";
import { statuses } from "../db/schema/statuses.js";
import { createCollection } from "../entities/collection/queries.js";
import { createTrack } from "../entities/track/queries.js";
import { setupSuite } from "../test/fixtures.js";

const suite = setupSuite("Statuses");
const {
  requireProject,
  request,
  requestAs,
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
      ).toBe(409);
    } finally {
      await request("owner", `/projects/${otherProjectId}`, {
        method: "DELETE",
      });
    }
  });

  type Listed = {
    id: number;
    name: string;
    percentage: number;
    projectId: number | null;
  };
  const listOf = async (
    projectId: number,
    caller: Parameters<typeof requestAs>[0]
  ) =>
    (await (
      await requestAs(caller, `/projects/${projectId}/statuses`)
    ).json()) as Listed[];

  it("gives a new project its own statuses, which can be renamed, reordered and deleted down to one", async () => {
    const { id: projectId, owner } = await throwawayProject("Own Statuses");
    const send = (method: string, path: string, body?: unknown) =>
      requestAs(owner, path, { method, body: JSON.stringify(body) });
    const names = async () =>
      (await listOf(projectId, owner)).map((status) => status.name);

    const [todo, progress, complete] = await listOf(projectId, owner);
    expect(await names()).toEqual(["To Do", "In Progress", "Complete"]);
    expect(todo!.projectId).toBe(projectId);

    expect(
      (await send("PATCH", `/statuses/${progress!.id}`, { name: "Mixing" }))
        .status
    ).toBe(200);
    const added = await send("POST", "/statuses", {
      name: "Mastering",
      percentage: 80,
      projectId,
    });
    expect(added.status).toBe(201);
    // It lands by its percentage rather than after Complete.
    expect(await names()).toEqual(["To Do", "Mixing", "Mastering", "Complete"]);

    const mastering = ((await added.json()) as Listed).id;
    const order = [complete!.id, mastering, progress!.id, todo!.id];
    const reordered = await send(
      "PUT",
      `/projects/${projectId}/statuses/order`,
      {
        ids: order,
      }
    );
    expect(reordered.status).toBe(200);
    expect((await listOf(projectId, owner)).map(({ id }) => id)).toEqual(order);
    for (const ids of [order.slice(1), [...order.slice(1), order[1]!]]) {
      expect(
        (await send("PUT", `/projects/${projectId}/statuses/order`, { ids }))
          .status
      ).toBe(400);
    }

    const track = (await (
      await send("POST", "/tracks", {
        title: "Moved On",
        artists: ["A"],
        projectId,
        statusId: todo!.id,
      })
    ).json()) as { id: number; statusId: number };
    expect(track.statusId).toBe(todo!.id);

    for (const { id } of [todo!, progress!, { id: mastering }]) {
      expect((await send("DELETE", `/statuses/${id}`)).status).toBe(204);
    }
    const left = (await (
      await requestAs(owner, `/tracks/${track.id}`)
    ).json()) as { statusId: number };
    expect(left.statusId).toBe(complete!.id);
    expect((await send("DELETE", `/statuses/${complete!.id}`)).status).toBe(
      409
    );
  });

  it("creates, lists, updates, and deletes a project status", async () => {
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
    expect(rows.every((r) => r.projectId === suite.projectId)).toBe(true);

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

  it("answers softly for the shared status a link or an open tab still names", async () => {
    requireProject();
    const { projectId } = suite;
    const [shared] = await db
      .select({ id: statuses.id })
      .from(statuses)
      .where(isNull(statuses.projectId));
    const statusId = shared!.id;
    const track = await suite.mkTrack("Kept Its Status");
    const collection = await suite.mkCollection("Kept Its Status");
    const send = async (method: string, path: string, body: unknown) =>
      (await request("owner", path, { method, body: JSON.stringify(body) }))
        .status;

    for (const list of ["tracks", "collections"]) {
      const res = await request(
        "owner",
        `/projects/${projectId}/${list}/paginated?status=${statusId}`
      );
      expect(res.status).toBe(200);
      expect((await res.json()).rows).toEqual([]);
    }
    expect(await send("PATCH", `/tracks/${track}`, { statusId })).toBe(404);
    expect(
      await send("PATCH", `/collections/${collection}`, { statusId })
    ).toBe(404);
    expect(
      await send("PATCH", "/tracks/bulk", {
        projectId,
        selection: { ids: [track] },
        patch: { statusId },
      })
    ).toBe(404);
    expect(
      await send("POST", "/tracks", {
        projectId,
        title: "From An Old Tab",
        artists: [],
        statusId,
      })
    ).toBe(404);
    expect(await send("PATCH", `/statuses/${statusId}`, { name: "X" })).toBe(
      403
    );
    const left = await (await request("owner", `/tracks/${track}`)).json();
    expect(left.statusId).not.toBe(statusId);
  });

  it("finds a create's default status on the transaction the create is in", async () => {
    // Waiting for a second connection while holding one starves the pool when
    // several creates run at once. A status only this transaction can see
    // shows which connection was asked.
    const { projectId } = suite;
    const rolledBack = new Error("rolled back");
    let seen: { first?: number; track?: number | null; ep?: number | null } =
      {};
    await db
      .transaction(async (tx) => {
        const [first] = await tx
          .insert(statuses)
          .values({
            projectId,
            name: uniqueStatusName("Uncommitted"),
            percentage: 0,
            rank: -1,
          })
          .returning();
        const track = await createTrack({ projectId, title: "In tx" }, tx);
        const ep = await createCollection({ projectId, title: "In tx" }, tx);
        seen = {
          first: first?.id,
          track: track.statusId,
          ep: ep.statusId,
        };
        throw rolledBack;
      })
      .catch((error: unknown) => {
        if (error !== rolledBack) throw error;
      });
    expect(seen.first).toBeNumber();
    expect(seen.track).toBe(seen.first!);
    expect(seen.ep).toBe(seen.first!);
  });
});
