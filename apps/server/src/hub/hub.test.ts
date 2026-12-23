import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it, spyOn } from "bun:test";
import { and, asc, eq, inArray } from "drizzle-orm";
import pg from "pg";
import { db } from "../db/index.js";
import { recordRevisions } from "../db/queries/saves.js";
import { repoObjects, saveSampleObjects } from "../db/schema/objects.js";
import { branches, commits } from "../db/schema/repos.js";
import { saves } from "../db/schema/saves.js";
import { OBJECT_READ_CONCURRENCY } from "../lib/concurrency.js";
import { packRecords } from "../lib/object-pack.js";
import {
  objectKey,
  setStorageBackend,
  storageBackend,
} from "../lib/storage.js";
import {
  adoptNewSet,
  commitPayload,
  hashOf,
  objectsOf,
  pushCommits,
  pushSaves,
  savePayload,
  trackSeeds,
} from "../test/dit-history.js";
import { objectRecord } from "../test/dit-objects.js";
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

  it("batches multi-save pushes and scanner claims into bounded SQL statements", async () => {
    requireProject();
    const set = await adoptNewSet(suite, "Batched saves");
    const scannerMeta = {
      tempo: "120",
      timeSignature: "4/4",
      rootNote: null,
      scale: null,
      tracksCount: 4,
      scenesCount: 2,
      dawVersion: "12.1",
      structure: null,
      samplePaths: null,
    };

    const scannerCount = 10;
    const totalSaves = 60;
    await recordRevisions(
      Array.from({ length: scannerCount }, (_, i) => ({
        sessionId: set.sessionId,
        projectId: suite.projectId,
        fileUpdatedAt: new Date(T0 + i * 1000),
        source: "scan" as const,
        machineName: "scanner box",
        meta: scannerMeta,
      }))
    );
    const beforeClaim = await db
      .select({ id: saves.id, fileUpdatedAt: saves.fileUpdatedAt })
      .from(saves)
      .where(eq(saves.sessionId, set.sessionId))
      .orderBy(asc(saves.fileUpdatedAt));

    const batch = Array.from({ length: totalSaves }, (_, i) =>
      savePayload(`bsave-${i}`, T0 + i * 1000, {
        machineName: "studio",
        meta: { ...scannerMeta, tempo: "128" },
      })
    );

    // Warm up machine registration before counting push SQL statements.
    await pushSaves(suite, set, "main", [
      savePayload("bsave-warmup", T0 - 10_000),
    ]);

    const querySpy = spyOn(pg.Client.prototype, "query");
    querySpy.mockClear();
    try {
      const res = await pushSaves(suite, set, "main", batch);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ saved: totalSaves });

      // Constant chunked statements instead of O(S) per-save queries.
      expect(querySpy.mock.calls.length).toBeLessThanOrEqual(25);
    } finally {
      querySpy.mockRestore();
    }

    const rows = await db
      .select()
      .from(saves)
      .where(eq(saves.sessionId, set.sessionId))
      .orderBy(asc(saves.fileUpdatedAt));
    // 1 warmup + 60 pushed saves.
    expect(rows).toHaveLength(totalSaves + 1);

    const claimed = rows.slice(1, 1 + scannerCount);
    expect(claimed.map((r) => r.id)).toEqual(beforeClaim.map((r) => r.id));
    for (const row of claimed) {
      expect(row.source).toBe("scan");
      expect(row.machineName).toBe("scanner box");
      expect(row.meta).toMatchObject({ tempo: "120" });
      expect(row.hash).not.toBeNull();
    }
    const inserted = rows.slice(1 + scannerCount);
    for (const row of inserted) {
      expect(row.source).toBe("dit");
      expect(row.machineName).toBe("studio");
      expect(row.meta).toMatchObject({ tempo: "128" });
    }
  });

  it("deduplicates repeated hashes within one save batch and rejects conflicting timestamps", async () => {
    requireProject();
    const set = await adoptNewSet(suite, "Save batch dedup");
    const baseMeta = {
      tempo: "120",
      timeSignature: "4/4",
      rootNote: null,
      scale: null,
      tracksCount: 2,
      scenesCount: 1,
      dawVersion: "12.1",
      structure: null,
      samplePaths: null,
    };

    await recordRevisions([
      {
        sessionId: set.sessionId,
        projectId: suite.projectId,
        fileUpdatedAt: new Date(T0),
        source: "scan",
        machineName: "scanner box",
        meta: baseMeta,
      },
    ]);

    const sampleRef = {
      path: "Samples/kick.wav",
      kind: "project" as const,
      object: hashOf("dedup-sample-kick"),
      size: 1024,
    };
    const claimed = savePayload("dedup-claim", T0, {
      machineName: "studio",
      meta: { ...baseMeta, tempo: "140" },
    });
    const claimedRepeat = {
      ...claimed,
      fileUpdatedAt: T0 + 5_000,
      machineName: "laptop",
      meta: { ...baseMeta, tempo: "150" },
      samples: [sampleRef],
    };
    const ditFirst = savePayload("dedup-dit", T0 + 10_000, {
      machineName: "studio",
      meta: { ...baseMeta, tempo: "125" },
    });
    const ditSecond = {
      ...ditFirst,
      fileUpdatedAt: T0 + 20_000,
      machineName: "laptop",
      meta: { ...baseMeta, tempo: "132" },
    };

    const ok = await pushSaves(suite, set, "main", [
      claimed,
      claimedRepeat,
      ditFirst,
      ditSecond,
    ]);
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ saved: 4 });

    const rows = await db
      .select()
      .from(saves)
      .where(eq(saves.sessionId, set.sessionId))
      .orderBy(asc(saves.fileUpdatedAt));
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      source: "scan",
      hash: claimed.hash,
      machineName: "scanner box",
    });
    expect(rows[0]!.meta).toMatchObject({
      tempo: "120",
      samples: [sampleRef],
    });
    expect(rows[1]).toMatchObject({
      source: "dit",
      hash: ditFirst.hash,
      fileUpdatedAt: new Date(T0 + 10_000),
      machineName: "laptop",
    });
    expect(rows[1]!.meta).toMatchObject({ tempo: "132" });

    // Conflicting hashes at the same timestamp inside one batch fail with 409 and roll back.
    const clash = await pushSaves(suite, set, "main", [
      savePayload("clash-ok", T0 + 30_000),
      savePayload("clash-a", T0 + 40_000),
      savePayload("clash-b", T0 + 40_000),
    ]);
    expect(clash.status).toBe(409);
    const afterClash = await db
      .select({ id: saves.id })
      .from(saves)
      .where(eq(saves.sessionId, set.sessionId));
    expect(afterClash).toHaveLength(2);
  });

  it("batches multi-commit pushes with lineage, samples, intra-batch merges, and late-sample replays into bounded SQL statements", async () => {
    requireProject();
    const set = await adoptNewSet(suite, "Batched commits");
    // A second repo in the same project holds lineage objects so linkLineageObjects
    // exercises its batched cross-repo claim INSERT path.
    const donor = await adoptNewSet(suite, "Batched commits donor");

    const commitCount = 30;
    const sampleHashes = Array.from({ length: commitCount }, (_, i) =>
      hashOf(`bcommit-sample-${i}`)
    );
    const lineagePairs = Array.from({ length: commitCount }, (_, i) => [
      hashOf(`bcommit-lin-save-${i}`),
      hashOf(`bcommit-lin-commit-${i}`),
    ]);
    const pushedSaves = Array.from({ length: commitCount }, (_, i) =>
      savePayload(`bc-save-${i}`, T0 + i * 1000, {
        meta: {
          tempo: "124",
          timeSignature: "4/4",
          rootNote: null,
          scale: null,
          tracksCount: 2,
          scenesCount: 1,
          dawVersion: "12.1",
          structure: null,
          samplePaths: [`Samples/s${i}.wav`],
        },
        samples: [
          {
            path: `Samples/s${i}.wav`,
            kind: "project" as const,
            object: sampleHashes[i]!,
            size: 1024,
          },
        ],
      })
    );

    expect((await pushSaves(suite, set, "main", pushedSaves)).status).toBe(200);
    // Seed tree/side for all saves, and sample objects only for commits 5..29
    // so commits 0..4 attach late samples on replay.
    await seedObjects(set.repoId, owner.userId, [
      ...pushedSaves.flatMap(objectsOf),
      ...sampleHashes.slice(5),
    ]);
    await seedObjects(donor.repoId, owner.userId, lineagePairs.flat());

    const commitPayloads = pushedSaves.map((save, i) =>
      commitPayload(
        `bc-${i}`,
        i === 0 ? null : hashOf(`commit-bc-${i - 1}`),
        [save],
        {
          // Commit 15 merges commit 5 from earlier in the same batch.
          ...(i === 15 ? { mergeParentHash: hashOf("commit-bc-5") } : {}),
          lineageObjects: lineagePairs[i]!,
          sampleObjects: [sampleHashes[i]!],
        }
      )
    );

    const querySpy = spyOn(pg.Client.prototype, "query");
    querySpy.mockClear();
    try {
      const res = await pushCommits(suite, set, "main", commitPayloads);
      expect(res.status).toBe(201);
      expect(await res.json()).toEqual({ inserted: commitCount });

      // Constant chunked statements instead of 8-12 queries per commit.
      expect(querySpy.mock.calls.length).toBeLessThanOrEqual(30);
    } finally {
      querySpy.mockRestore();
    }

    const insertedCommits = await db
      .select()
      .from(commits)
      .where(eq(commits.sessionId, set.sessionId))
      .orderBy(asc(commits.id));
    expect(insertedCommits).toHaveLength(commitCount);
    expect(insertedCommits[0]!.parentId).toBeNull();
    for (let i = 1; i < commitCount; i++) {
      expect(insertedCommits[i]!.parentId).toBe(insertedCommits[i - 1]!.id);
    }
    expect(insertedCommits[15]!.mergeParentId).toBe(insertedCommits[5]!.id);

    const storedSaves = await db
      .select({ id: saves.id, contentState: saves.contentState })
      .from(saves)
      .where(eq(saves.sessionId, set.sessionId))
      .orderBy(asc(saves.fileUpdatedAt));
    expect(storedSaves.every((s) => s.contentState === "stored")).toBe(true);

    const linkedLineage = await db
      .select({ hash: repoObjects.objectHash })
      .from(repoObjects)
      .where(
        and(
          eq(repoObjects.repoId, set.repoId),
          inArray(repoObjects.objectHash, lineagePairs.flat())
        )
      );
    expect(linkedLineage).toHaveLength(commitCount * 2);

    const initialSampleLinks = await db
      .select({ saveId: saveSampleObjects.saveId })
      .from(saveSampleObjects)
      .where(
        inArray(
          saveSampleObjects.saveId,
          storedSaves.map((s) => s.id)
        )
      );
    expect(initialSampleLinks).toHaveLength(commitCount - 5);

    // Seed late-arriving samples for commits 0..4 and replay them alongside 5 new commits.
    await seedObjects(set.repoId, owner.userId, sampleHashes.slice(0, 5));
    const extraSaves = Array.from({ length: 5 }, (_, i) =>
      savePayload(`bc-extra-${i}`, T0 + (commitCount + i) * 1000)
    );
    expect((await pushSaves(suite, set, "main", extraSaves)).status).toBe(200);
    await seedObjects(set.repoId, owner.userId, extraSaves.flatMap(objectsOf));
    const extraCommits = extraSaves.map((save, i) =>
      commitPayload(
        `bc-extra-${i}`,
        i === 0
          ? commitPayloads.at(-1)!.hash
          : hashOf(`commit-bc-extra-${i - 1}`),
        [save]
      )
    );

    const replaySpy = spyOn(pg.Client.prototype, "query");
    replaySpy.mockClear();
    try {
      const res = await pushCommits(suite, set, "main", [
        ...commitPayloads.slice(0, 5),
        ...extraCommits,
      ]);
      expect(res.status).toBe(201);
      expect(await res.json()).toEqual({ inserted: 5 });
      expect(replaySpy.mock.calls.length).toBeLessThanOrEqual(30);
    } finally {
      replaySpy.mockRestore();
    }

    const finalSampleLinks = await db
      .select({ saveId: saveSampleObjects.saveId })
      .from(saveSampleObjects)
      .where(
        inArray(
          saveSampleObjects.saveId,
          storedSaves.map((s) => s.id)
        )
      );
    expect(finalSampleLinks).toHaveLength(commitCount);
  });

  it("rolls back an entire multi-commit batch on 400 lineage_not_held and 409 validation errors", async () => {
    requireProject();
    const set = await adoptNewSet(suite, "Commit rollback");
    const s1 = savePayload("rb-1", T0);
    const s2 = savePayload("rb-2", T0 + 1000);
    expect((await pushSaves(suite, set, "main", [s1, s2])).status).toBe(200);
    await seedObjects(set.repoId, owner.userId, [s1, s2].flatMap(objectsOf));

    // 400 lineage_not_held on the second commit rolls back both commits.
    const c1 = commitPayload("rb-c1", null, [s1]);
    const c2BadLineage = commitPayload("rb-c2", c1.hash, [s2], {
      lineageObjects: [hashOf("rb-missing-lineage")],
    });
    const badLineageRes = await pushCommits(suite, set, "main", [
      c1,
      c2BadLineage,
    ]);
    expect(badLineageRes.status).toBe(400);
    expect(await badLineageRes.json()).toMatchObject({
      code: "lineage_not_held",
    });

    // 409 missing object on the second commit rolls back both commits.
    const c2MissingObj = commitPayload("rb-c2-miss", c1.hash, [s2], {
      saves: [
        {
          hash: s2.hash,
          objects: [...objectsOf(s2), hashOf("rb-missing-obj")],
        },
      ],
    });
    const missingObjRes = await pushCommits(suite, set, "main", [
      c1,
      c2MissingObj,
    ]);
    expect(missingObjRes.status).toBe(409);

    const committed = await db
      .select({ id: commits.id })
      .from(commits)
      .where(eq(commits.sessionId, set.sessionId));
    expect(committed).toHaveLength(0);

    const [branch] = await db
      .select({ headCommitId: branches.headCommitId })
      .from(branches)
      .where(
        and(eq(branches.sessionId, set.sessionId), eq(branches.name, "main"))
      );
    expect(branch!.headCommitId).toBeNull();

    const saveRows = await db
      .select({ contentState: saves.contentState })
      .from(saves)
      .where(eq(saves.sessionId, set.sessionId));
    expect(saveRows.every((row) => row.contentState === "none")).toBe(true);
  });

  it("prefetches objects/fetch pack frames with bounded concurrency and exact requested order", async () => {
    requireProject();
    const set = await adoptNewSet(suite, "Hub v1 Bounded Fetch");
    const count = OBJECT_READ_CONCURRENCY + 8;
    const records = Array.from({ length: count }, (_, i) =>
      objectRecord(`hub-fetch-bounded-${randomUUID()}-${i}`, 1)
    );
    const hashes = records.map((record) => record.hash);
    await seedObjects(set.repoId, owner.userId, hashes);

    const framesByKey = new Map<string, Uint8Array>(
      records.map((record) => [objectKey(record.hash), record.frame])
    );

    let arrived = 0;
    let releaseBarrier!: () => void;
    const barrier = new Promise<void>((resolve) => {
      releaseBarrier = resolve;
    });

    let inFlight = 0;
    let peakInFlight = 0;
    const base = storageBackend();

    setStorageBackend({
      kind: base.kind,
      exists: (key) => base.exists(key),
      stat: (key) => base.stat(key),
      readBytes: async (key: string) => {
        const mockFrame = framesByKey.get(key);
        if (!mockFrame) return base.readBytes(key);
        inFlight++;
        peakInFlight = Math.max(peakInFlight, inFlight);
        try {
          arrived++;
          if (arrived >= OBJECT_READ_CONCURRENCY) {
            releaseBarrier();
          }
          await barrier;
          return mockFrame;
        } finally {
          inFlight--;
        }
      },
      readStream: (key, range) => base.readStream(key, range),
      putBytes: (key, bytes, contentType) =>
        base.putBytes(key, bytes, contentType),
      putFromFile: (key, sourcePath, contentType) =>
        base.putFromFile(key, sourcePath, contentType),
      putObjects: (files) => base.putObjects(files),
      remove: (key) => base.remove(key),
      listEntries: () => base.listEntries(),
      withLocalFile: (key, fn) => base.withLocalFile(key, fn),
      ...(base.localPath ? { localPath: (key) => base.localPath!(key) } : {}),
      ...(base.stagingDir ? { stagingDir: () => base.stagingDir!() } : {}),
    });

    try {
      const res = await request(
        "viewer",
        `/dit/v1/repos/${set.repoId}/objects/fetch`,
        {
          method: "POST",
          body: JSON.stringify({ hashes }),
        }
      );
      expect(res.status).toBe(200);
      expect(res.body).not.toBeNull();

      const received: string[] = [];
      for await (const record of packRecords(res.body)) {
        received.push(record.hash);
      }

      expect(received).toEqual(hashes);
      expect(peakInFlight).toBeGreaterThan(1);
      expect(peakInFlight).toBeLessThanOrEqual(OBJECT_READ_CONCURRENCY);
      expect(peakInFlight).toBe(OBJECT_READ_CONCURRENCY);
    } finally {
      setStorageBackend(base);
    }
  });
});
