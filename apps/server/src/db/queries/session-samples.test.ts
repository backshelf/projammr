import { describe, expect, it, spyOn } from "bun:test";
import { eq, sql } from "drizzle-orm";
import { setBindParamLimitForTest } from "../../lib/chunk.js";
import { setupSuite } from "../../test/fixtures.js";
import { db } from "../index.js";
import type { SessionSample } from "../schema/samples.js";
import { sessionSamples } from "../schema/session-samples.js";
import { sessions } from "../schema/sessions.js";
import {
  otherSessionCountsForSamples,
  replaceSessionSamples,
  samplesForSessions,
} from "./session-samples.js";

const suite = setupSuite("Session samples");

const kick: SessionSample = {
  path: "Samples/kick.wav",
  kind: "project",
  status: "present",
};
const snare: SessionSample = {
  path: "/Users/x/snare.wav",
  kind: "outside",
  status: "missing",
};
const hat: SessionSample = {
  path: "Samples/hat.wav",
  kind: "library",
  status: "unknown",
};

describe("session samples", () => {
  it("keeps a file the DAW ships with as a library sample, stored now or before", async () => {
    suite.requireProject();
    const mac =
      "/Applications/Ableton Live 12 Suite.app/Contents/App-Resources/Builtin/Samples/Tick.wav";
    const windows =
      "C:\\ProgramData\\Ableton\\Live 12 Suite\\Resources\\Builtin\\Samples\\Tick.wav";
    const { id } = await suite.mkSession();
    const reported = [mac, windows, "/Users/x/Resources/Builtin.wav"].map(
      (path): SessionSample => ({
        path,
        kind: "outside",
        status: "present",
      })
    );
    const kinds = async () =>
      (await samplesForSessions([id])).get(id)!.map((sample) => sample.kind);

    await db.transaction((tx) =>
      replaceSessionSamples(tx, id, suite.projectId, reported)
    );
    expect(await kinds()).toEqual(["library", "library", "outside"]);

    await db
      .update(sessionSamples)
      .set({ kind: "outside" })
      .where(eq(sessionSamples.sessionId, id));
    await db.execute(
      sql.raw(
        await Bun.file(
          new URL(
            "../migrations/20261225122602_builtin-samples-are-library/migration.sql",
            import.meta.url
          )
        ).text()
      )
    );
    expect(await kinds()).toEqual(["library", "library", "outside"]);
  });

  it("deduplicates repeated paths to the last entry in order and cascades on session delete", async () => {
    suite.requireProject();
    const { id } = await suite.mkSession();
    await db.transaction((tx) =>
      replaceSessionSamples(tx, id, suite.projectId, [
        kick,
        snare,
        { ...kick, kind: "library", status: "missing" },
      ])
    );

    expect((await samplesForSessions([id])).get(id)).toEqual([
      snare,
      { ...kick, kind: "library", status: "missing" },
    ]);

    await db.delete(sessions).where(eq(sessions.id, id));
    expect(
      await db
        .select()
        .from(sessionSamples)
        .where(eq(sessionSamples.sessionId, id))
    ).toEqual([]);
  });

  it("counts other sessions per sample path within the same project and excludes self and other projects", async () => {
    suite.requireProject();
    const s1 = await suite.mkSession({ name: "Reuse S1" });
    const s2 = await suite.mkSession({ name: "Reuse S2" });
    const s3 = await suite.mkSession({ name: "Reuse S3" });

    // Create a separate project with a session sharing the same path.
    const { id: otherProjId, owner: otherOwner } = await suite.throwawayProject(
      "Other Reuse Project"
    );
    const otherSessRes = await suite.requestAs(otherOwner, "/sessions", {
      method: "POST",
      body: JSON.stringify({
        name: "Other Project Session",
        daw: "ableton",
        projectId: otherProjId,
        samples: [kick, snare],
      }),
    });
    expect(otherSessRes.status).toBe(201);

    await db.transaction(async (tx) => {
      await replaceSessionSamples(tx, s1.id, suite.projectId, [
        kick,
        snare,
        hat,
      ]);
      await replaceSessionSamples(tx, s2.id, suite.projectId, [kick, snare]);
      await replaceSessionSamples(tx, s3.id, suite.projectId, [kick]);
    });

    const counts = await otherSessionCountsForSamples(suite.projectId, s1.id, [
      kick.path,
      snare.path,
      hat.path,
    ]);
    expect(counts.get(kick.path)).toBe(2);
    expect(counts.get(snare.path)).toBe(1);
    expect(counts.has(hat.path)).toBe(false);
  });

  it("short-circuits without querying when given zero sample paths", async () => {
    suite.requireProject();
    const s1 = await suite.mkSession({ name: "Empty Samples" });
    const selectSpy = spyOn(db, "select");
    try {
      const counts = await otherSessionCountsForSamples(
        suite.projectId,
        s1.id,
        []
      );
      expect(counts.size).toBe(0);
      expect(selectSpy).not.toHaveBeenCalled();
    } finally {
      selectSpy.mockRestore();
    }
  });

  it("chunks large path lists to stay within bindParamLimit", async () => {
    suite.requireProject();
    const s1 = await suite.mkSession({ name: "Chunk S1" });
    const s2 = await suite.mkSession({ name: "Chunk S2" });

    const paths = Array.from({ length: 7 }, (_, i) => `Samples/chunk-${i}.wav`);
    const list: SessionSample[] = paths.map((path) => ({
      path,
      kind: "project",
      status: "present",
    }));

    await db.transaction(async (tx) => {
      await replaceSessionSamples(tx, s1.id, suite.projectId, list);
      await replaceSessionSamples(tx, s2.id, suite.projectId, list.slice(0, 5));
    });

    // With bindParamLimit = 4, step = 4 - 2 = 2 paths per batch (4 batches for 7 paths).
    setBindParamLimitForTest(4);
    const selectSpy = spyOn(db, "select");
    try {
      const counts = await otherSessionCountsForSamples(
        suite.projectId,
        s1.id,
        paths
      );
      expect(selectSpy).toHaveBeenCalledTimes(4);
      for (let i = 0; i < 5; i++) {
        expect(counts.get(paths[i]!)).toBe(1);
      }
      expect(counts.has(paths[5]!)).toBe(false);
      expect(counts.has(paths[6]!)).toBe(false);
    } finally {
      selectSpy.mockRestore();
      setBindParamLimitForTest(undefined);
    }
  });
});
