import { describe, expect, it } from "bun:test";
import {
  assertDemoDatabase,
  assertDemoNotesKey,
  assertNotMainCheckoutRoot,
  isInside,
  migrationPlan,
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
});
