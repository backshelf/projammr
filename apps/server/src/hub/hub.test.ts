import { afterAll, describe, expect, it } from "bun:test";
import { eq } from "drizzle-orm";
import { db } from "../db/index.js";
import { commits } from "../db/schema/repos.js";
import {
  adoptNewSet,
  commitPayload,
  objectsOf,
  pushCommits,
  pushSaves,
  savePayload,
  trackSeeds,
} from "../test/dit-history.js";
import { setupSuite } from "../test/fixtures.js";
import {
  DIT_PROTOCOL_VERSION,
  DIT_PROTOCOL_VERSION_HEADER,
} from "./protocol.js";

const suite = setupSuite("Dit Hub v1");
const { owner, requireProject, request, expectAccess } = suite;

const T0 = Date.UTC(2026, 7, 1);
const { seedObjects, removeSeeded } = trackSeeds();

afterAll(async () => {
  await removeSeeded();
});

describe("Generic dit hub (/api/dit/v1)", () => {
  it("echoes X-Dit-Protocol-Version: 1 on success and error replies and rejects unsupported versions with 426", async () => {
    requireProject();

    const anon = await request("anonymous", "/dit/v1/limits");
    expect(anon.status).toBe(401);
    expect(anon.headers.get(DIT_PROTOCOL_VERSION_HEADER)).toBe(
      DIT_PROTOCOL_VERSION
    );

    const ok = await request("viewer", "/dit/v1/limits", {
      headers: { [DIT_PROTOCOL_VERSION_HEADER]: DIT_PROTOCOL_VERSION },
    });
    expect(ok.status).toBe(200);
    expect(ok.headers.get(DIT_PROTOCOL_VERSION_HEADER)).toBe(
      DIT_PROTOCOL_VERSION
    );
    const limits = await ok.json();
    expect(limits).toMatchObject({
      protocolVersion: 1,
      pushSamplesEverywhere: expect.any(Boolean),
    });
    expect(limits.maxBytes).toBeGreaterThan(0);

    const unsupported = await request("viewer", "/dit/v1/limits", {
      headers: { [DIT_PROTOCOL_VERSION_HEADER]: "999" },
    });
    expect(unsupported.status).toBe(426);
    expect(unsupported.headers.get(DIT_PROTOCOL_VERSION_HEADER)).toBe(
      DIT_PROTOCOL_VERSION
    );
    expect(await unsupported.json()).toMatchObject({
      code: "unsupported_protocol_version",
      details: { supported: [1] },
    });

    const missing = await request("owner", "/dit/v1/repos/999999999");
    expect(missing.status).toBe(404);
    expect(missing.headers.get(DIT_PROTOCOL_VERSION_HEADER)).toBe(
      DIT_PROTOCOL_VERSION
    );
  });

  it("exposes set-scoped branches and commits under /dit/v1/repos/:id/sets/:setId/*", async () => {
    requireProject();
    const set = await adoptNewSet(suite, "Hub v1 Set Reads");
    const s1 = savePayload("hv1-1", T0);
    const s2 = savePayload("hv1-2", T0 + 10_000);
    const sAlt = savePayload("hv1-alt", T0 + 20_000);
    await pushSaves(suite, set, "main", [s1, s2]);
    await pushSaves(suite, set, "alt", [sAlt]);
    await seedObjects(
      set.repoId,
      owner.userId,
      [s1, s2, sAlt].flatMap(objectsOf)
    );

    const c1 = commitPayload("hv1-c1", null, [s1]);
    const c2 = commitPayload("hv1-c2", c1.hash, [s2]);
    const cAlt = commitPayload("hv1-alt", c1.hash, [sAlt]);
    expect((await pushCommits(suite, set, "main", [c1, c2])).status).toBe(201);
    expect((await pushCommits(suite, set, "alt", [cAlt])).status).toBe(201);

    const repoRes = await request("viewer", `/dit/v1/repos/${set.repoId}`);
    expect(repoRes.status).toBe(200);
    expect(repoRes.headers.get(DIT_PROTOCOL_VERSION_HEADER)).toBe(
      DIT_PROTOCOL_VERSION
    );
    expect(await repoRes.json()).toMatchObject({
      id: set.repoId,
      protocolVersion: 1,
    });

    const branchesPath = `/dit/v1/repos/${set.repoId}/sets/${set.ditSetId}/branches`;
    await expectAccess("GET", branchesPath, {
      viewer: 200,
      editor: 200,
      owner: 200,
    });
    const branchesRes = await request("viewer", branchesPath);
    expect(branchesRes.headers.get(DIT_PROTOCOL_VERSION_HEADER)).toBe(
      DIT_PROTOCOL_VERSION
    );
    const branches = (await branchesRes.json()) as {
      name: string;
      headCommitHash: string | null;
    }[];
    expect(branches.map((b) => b.name).sort()).toEqual(["alt", "main"]);
    expect(branches.find((b) => b.name === "main")?.headCommitHash).toBe(
      c2.hash
    );

    const commitsPath = `/dit/v1/repos/${set.repoId}/sets/${set.ditSetId}/commits`;
    await expectAccess("GET", commitsPath, {
      viewer: 200,
      editor: 200,
      owner: 200,
    });

    const mainOnly = (await (
      await request("viewer", `${commitsPath}?branch=main`)
    ).json()) as { id: number; hash: string }[];
    expect(mainOnly.map((c) => c.hash)).toEqual([c2.hash, c1.hash]);

    const paged = (await (
      await request(
        "viewer",
        `${commitsPath}?branch=main&before=${mainOnly[0]!.id}`
      )
    ).json()) as { hash: string }[];
    expect(paged.map((c) => c.hash)).toEqual([c1.hash]);

    expect(
      (
        await request(
          "viewer",
          `/dit/v1/repos/${set.repoId}/sets/nonexistent-set/commits`
        )
      ).status
    ).toBe(404);
  });

  it("removes legacy generic hub routes from /api/repos/* and /api/commits/:id", async () => {
    requireProject();
    const set = await adoptNewSet(suite, "No Legacy Shims");
    const s1 = savePayload("noshim-1", T0);
    await pushSaves(suite, set, "main", [s1]);
    await seedObjects(set.repoId, owner.userId, objectsOf(s1));
    const c1 = commitPayload("noshim-c1", null, [s1]);
    expect((await pushCommits(suite, set, "main", [c1])).status).toBe(201);

    const [row] = await db
      .select({ id: commits.id })
      .from(commits)
      .where(eq(commits.repoId, set.repoId));

    expect((await request("owner", `/repos/${set.repoId}`)).status).toBe(404);
    expect(
      (
        await request("owner", `/repos/${set.repoId}`, {
          method: "PATCH",
          body: JSON.stringify({ pushSamples: true }),
        })
      ).status
    ).toBe(404);
    expect(
      (
        await request("owner", `/repos/${set.repoId}/sets`, {
          method: "POST",
          body: JSON.stringify({ ditSetId: "x", fileName: "X.als" }),
        })
      ).status
    ).toBe(404);
    expect(
      (
        await request("owner", `/repos/${set.repoId}/objects/missing`, {
          method: "POST",
          body: JSON.stringify({ hashes: [s1.tree] }),
        })
      ).status
    ).toBe(404);
    expect((await request("owner", `/commits/${row!.id}`)).status).toBe(404);
  });
});
