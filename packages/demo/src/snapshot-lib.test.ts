import { mkdtemp, mkdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import { assertWorkspaceEnv, linkLatestSnapshot } from "./snapshot-io";
import {
  assertDemoDatabase,
  assertDemoNotesKey,
  assertNotMainCheckoutRoot,
  expandHome,
  isInside,
  migrationPlan,
  readEnvValue,
  resolveSnapshotRef,
  setEnvValues,
  shiftTimestampsSql,
} from "./snapshot-lib";

describe("demo snapshot safety guards", () => {
  it("refuses the main checkout root and allows a linked worktree", () => {
    const main = "/home/someone/dev/projammr-monorepo";
    for (const root of [main, `${main}/`, `${main}/packages/..`]) {
      expect(() => assertNotMainCheckoutRoot(root, main)).toThrow(
        "is the main checkout"
      );
    }
    expect(() =>
      assertNotMainCheckoutRoot("/home/someone/worktrees/demo", main)
    ).not.toThrow();
  });

  it("refuses the owner database, system databases, or unreadable main config", () => {
    for (const database of ["projammr", "postgres", "template0", "template1"]) {
      expect(() => assertDemoDatabase(database, "projammr")).toThrow(
        "not a demo database"
      );
    }
    expect(() => assertDemoDatabase("projammr_demo", undefined)).toThrow(
      "could not read the main checkout's DATABASE_URL"
    );
    expect(() => assertDemoDatabase("projammr_demo", "projammr")).not.toThrow();
  });

  it("refuses the main checkout notes key without leaking it in errors", () => {
    expect(assertDemoNotesKey("demo-key", "main-key")).toBe("demo-key");
    let message = "";
    try {
      assertDemoNotesKey("main-key", "main-key");
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain("run `demo-env` first");
    expect(message).not.toContain("main-key");
    expect(() => assertDemoNotesKey(undefined, "main-key")).toThrow(
      "run `demo-env` first"
    );
  });

  it("rejects paths outside the workspace including sibling prefix collisions", () => {
    expect(isInside("/w", "/w/apps/server/static")).toBe(true);
    expect(isInside("/w/a", "/w")).toBe(false);
    expect(isInside("/w/a", "/w/ab")).toBe(false);
  });

  it("quotes SQL identifiers safely and plans forward migrations in order", () => {
    const [sql] = shiftTimestampsSql([{ table: 'a"b', column: "c" }], 1);
    expect(sql).toStartWith(`UPDATE "a""b" SET`);
    expect(() => shiftTimestampsSql([], -1)).toThrow("non-negative");

    const repo = ["0003_c", "0001_a", "0002_b"];
    expect(migrationPlan("0001_a", repo)).toEqual({
      action: "forward",
      pending: ["0002_b", "0003_c"],
    });
    expect(migrationPlan("0004_d", repo).action).toBe("reseed");
  });

  it("handles Windows case-insensitive path guards in assertNotMainCheckoutRoot, isInside, and assertWorkspaceEnv", async () => {
    expect(() =>
      assertNotMainCheckoutRoot(
        "f:\\Dev\\Projammr",
        "F:\\dev\\projammr",
        "win32"
      )
    ).toThrow("is the main checkout");

    expect(
      isInside(
        "F:\\dev\\projammr",
        "f:\\Dev\\Projammr\\apps\\server\\static",
        "win32"
      )
    ).toBe(true);
    expect(
      isInside("F:\\dev\\projammr", "f:\\Dev\\projammr-other\\file", "win32")
    ).toBe(false);

    if (process.platform === "win32") {
      const root = await mkdtemp(join(tmpdir(), "pj-demo-env-"));
      try {
        const envDir = join(root, "apps", "server");
        await mkdir(envDir, { recursive: true });
        const envFile = join(envDir, ".env");
        await writeFile(envFile, "DATABASE_URL=postgres://localhost/demo\n");
        const flippedDrive =
          envFile[0] === envFile[0]!.toUpperCase()
            ? envFile[0]!.toLowerCase() + envFile.slice(1)
            : envFile[0]!.toUpperCase() + envFile.slice(1);
        const checked = await assertWorkspaceEnv(flippedDrive, root);
        expect(checked.toLowerCase()).toBe(
          (await realpath(envFile)).toLowerCase()
        );
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    }
  });

  it("handles Windows paths in resolveSnapshotRef, expandHome, and linkLatestSnapshot", async () => {
    expect(
      resolveSnapshotRef(".\\snapshots\\foo", "C:\\demo\\snapshots", "win32")
    ).toBe(".\\snapshots\\foo");
    expect(
      resolveSnapshotRef("D:\\custom\\snap", "C:\\demo\\snapshots", "win32")
    ).toBe("D:\\custom\\snap");
    expect(resolveSnapshotRef("latest", "C:\\demo\\snapshots", "win32")).toBe(
      "C:\\demo\\snapshots\\latest"
    );

    expect(expandHome("~\\Downloads", "C:\\Users\\alice")).toBe(
      "C:\\Users\\alice\\Downloads"
    );
    expect(expandHome("~/Downloads", "/home/alice")).toBe(
      "/home/alice/Downloads"
    );
    expect(expandHome("~", "C:\\Users\\alice")).toBe("C:\\Users\\alice");
    expect(expandHome("~other/dir", "/home/alice")).toBe("~other/dir");

    const root = await mkdtemp(join(tmpdir(), "pj-demo-latest-"));
    try {
      const snapA = join(root, "snap-a");
      const snapB = join(root, "snap-b");
      const latest = join(root, "latest");
      await mkdir(snapA);
      await mkdir(snapB);

      await linkLatestSnapshot(snapA, latest);
      expect((await realpath(latest)).toLowerCase()).toBe(
        (await realpath(snapA)).toLowerCase()
      );

      // Replacing an existing latest link/junction succeeds cleanly.
      await linkLatestSnapshot(snapB, latest);
      expect((await realpath(latest)).toLowerCase()).toBe(
        (await realpath(snapB)).toLowerCase()
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("preserves regex replacement $-sequences in setEnvValues", () => {
    const initial =
      'DATABASE_URL="postgres://old"\nNOTES_MASTER_KEY="old-key"\n';
    const secret = "p@$$w0rd$&1$1$'$`";
    const updated = setEnvValues(initial, {
      DATABASE_URL: `postgres://user:${secret}@localhost:5432/demo`,
      NOTES_MASTER_KEY: "abc$&def$$ghi",
    });

    expect(readEnvValue(updated, "DATABASE_URL")).toBe(
      `postgres://user:${secret}@localhost:5432/demo`
    );
    expect(readEnvValue(updated, "NOTES_MASTER_KEY")).toBe("abc$&def$$ghi");
  });
});
