import { existsSync } from "node:fs";
import { describe, expect, test } from "bun:test";
import { CRATE, OUT } from "./params";

describe("params script paths", () => {
  test("resolves native filesystem paths across platforms via fileURLToPath", () => {
    expect(existsSync(CRATE)).toBe(true);
    expect(existsSync(OUT)).toBe(true);
    expect(CRATE.startsWith("/C:")).toBe(false);
    expect(OUT.startsWith("/C:")).toBe(false);
  });
});
