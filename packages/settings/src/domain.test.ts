import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  cutMachineName,
  dawIdSchema,
  isDawId,
  MACHINE_NAME_MAX_LENGTH,
  roleSatisfies,
} from "./domain.js";
import { MEMBER_ROLES } from "./types.js";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");

describe("shared domain helpers", () => {
  it("orders MEMBER_ROLES monotonically in roleSatisfies", () => {
    for (let i = 0; i < MEMBER_ROLES.length; i++) {
      for (let j = 0; j < MEMBER_ROLES.length; j++) {
        // MEMBER_ROLES is ordered highest to lowest: owner > admin > editor > viewer.
        expect(roleSatisfies(MEMBER_ROLES[i]!, MEMBER_ROLES[j]!)).toBe(i <= j);
      }
    }
  });

  it("aligns isDawId and dawIdSchema on valid and invalid DAW ids", () => {
    for (const id of [
      "ableton",
      "reaper",
      "manual",
      "fl-studio",
      "a",
      "a".repeat(32),
    ]) {
      expect(isDawId(id)).toBe(true);
      expect(dawIdSchema.safeParse(id).success).toBe(true);
    }
    for (const id of [
      "",
      "-ableton",
      "Ableton",
      "ableton_live",
      "a".repeat(33),
    ]) {
      expect(isDawId(id)).toBe(false);
      expect(dawIdSchema.safeParse(id).success).toBe(false);
    }
  });

  it("truncates machine names at 64 UTF-16 code units without splitting surrogate pairs (Rust hub_name parity)", () => {
    expect(cutMachineName("  Studio Mac  ")).toBe("Studio Mac");
    expect(cutMachineName("a".repeat(70))).toBe(
      "a".repeat(MACHINE_NAME_MAX_LENGTH)
    );
    // 63 ASCII chars + 1 emoji (2 UTF-16 code units) => 65 units; must drop the whole emoji -> 63 units.
    const boundary = `${"a".repeat(63)}🎹`;
    expect(boundary.length).toBe(65);
    expect(cutMachineName(boundary)).toBe("a".repeat(63));
    // 62 ASCII chars + 1 emoji (2 UTF-16 code units) => exactly 64 units; kept intact.
    const exact = `${"a".repeat(62)}🎹`;
    expect(exact.length).toBe(64);
    expect(cutMachineName(exact)).toBe(exact);
  });

  it("is imported by server and client modules instead of duplicated locally", () => {
    const clientRoles = readFileSync(
      path.join(REPO_ROOT, "apps/client/src/lib/roles.ts"),
      "utf8"
    );
    expect(clientRoles).toContain("@workspace/settings");
    expect(clientRoles).not.toContain("roleRank");

    const serverAuthz = readFileSync(
      path.join(REPO_ROOT, "apps/server/src/db/queries/authorization.ts"),
      "utf8"
    );
    expect(serverAuthz).toContain("@workspace/settings");
    expect(serverAuthz).not.toContain("const roleRank");

    const clientDaw = readFileSync(
      path.join(REPO_ROOT, "apps/client/src/lib/daw.ts"),
      "utf8"
    );
    expect(clientDaw).toContain("@workspace/settings");
    expect(clientDaw).not.toContain("DAW_ID_PATTERN");

    const serverSessions = readFileSync(
      path.join(REPO_ROOT, "apps/server/src/db/schema/sessions.ts"),
      "utf8"
    );
    expect(serverSessions).toContain("@workspace/settings");
    expect(serverSessions).not.toContain("/^[a-z0-9][a-z0-9-]{0,31}$/");

    const serverMachines = readFileSync(
      path.join(REPO_ROOT, "apps/server/src/db/schema/machines.ts"),
      "utf8"
    );
    expect(serverMachines).toContain("@workspace/settings");
    expect(serverMachines).not.toContain("function cutMachineName");
  });
});
