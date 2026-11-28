import { randomUUID } from "node:crypto";
import { describe, expect, it } from "bun:test";
import { eq } from "drizzle-orm";
import type { db } from "../index.js";
import { withMigratedDatabase } from "../../test/database.js";
import { users } from "../schema/auth.js";
import { adminAudit } from "../schema/admin-audit.js";
import { recordAdminAction } from "./admin-audit.js";
import { changeInstanceUser } from "./instance-users.js";
import { deleteAccount } from "./account-deletion.js";

type Database = typeof db;

/** An account written straight to the row, the way Better Auth's adapter would. */
async function mkUser(
  database: Database,
  overrides: { instanceRole?: "admin" | "user"; disabled?: boolean } = {}
): Promise<string> {
  const id = randomUUID();
  await database.insert(users).values({
    id,
    name: id.slice(0, 8),
    email: `${id}@example.com`,
    instanceRole: overrides.instanceRole ?? "user",
    disabledAt: overrides.disabled ? new Date() : null,
  });
  return id;
}

const rowsAbout = (database: Database, targetUserId: string) =>
  database
    .select()
    .from(adminAudit)
    .where(eq(adminAudit.targetUserId, targetUserId));

describe("recordAdminAction", () => {
  it("records actor/target snapshots and survives target account deletion", async () => {
    await withMigratedDatabase(async (database) => {
      const admin = await mkUser(database, { instanceRole: "admin" });
      const target = await mkUser(database);
      const targetEmail = `${target}@example.com`;

      await recordAdminAction(
        {
          action: "account_disabled",
          actorId: admin,
          targetUserId: target,
        },
        database
      );

      const [before] = await rowsAbout(database, target);
      expect(before).toMatchObject({
        action: "account_disabled",
        actorId: admin,
        targetUserId: target,
        targetEmail,
      });
      expect(before?.actorEmail).toContain(admin);

      await database.delete(users).where(eq(users.id, target));

      // targetUserId is now unset by the FK's own ON DELETE SET NULL; the row
      // is found by its snapshot instead.
      const [after] = await database
        .select()
        .from(adminAudit)
        .where(eq(adminAudit.targetEmail, targetEmail));
      expect(after).toBeTruthy();
      expect(after?.targetUserId).toBeNull();
      expect(after?.targetEmail).toBe(targetEmail);
    });
  }, 30_000);
});

describe("changeInstanceUser audit trail", () => {
  it("audits role and enable/disable transitions and skips no-op patches", async () => {
    await withMigratedDatabase(async (database) => {
      const admin = await mkUser(database, { instanceRole: "admin" });
      const target = await mkUser(database);
      const disabledTarget = await mkUser(database, { disabled: true });
      const unchanged = await mkUser(database, { instanceRole: "user" });

      await changeInstanceUser(
        target,
        { instanceRole: "admin", disabled: true },
        admin,
        database
      );
      const combined = await rowsAbout(database, target);
      expect(combined.map((row) => row.action).sort()).toEqual([
        "account_disabled",
        "role_changed",
      ]);
      expect(combined.every((row) => row.actorId === admin)).toBe(true);

      // The patch `scripts/make-admin.ts` sends: un-disable rides along with promotion.
      await changeInstanceUser(
        disabledTarget,
        { instanceRole: "admin", disabled: false },
        disabledTarget,
        database
      );
      const promoted = await rowsAbout(database, disabledTarget);
      expect(promoted.map((row) => row.action).sort()).toEqual([
        "account_enabled",
        "role_changed",
      ]);
      const [row] = await database
        .select({
          instanceRole: users.instanceRole,
          disabledAt: users.disabledAt,
        })
        .from(users)
        .where(eq(users.id, disabledTarget));
      expect(row).toMatchObject({ instanceRole: "admin", disabledAt: null });

      await changeInstanceUser(
        unchanged,
        { instanceRole: "user" },
        admin,
        database
      );
      expect(await rowsAbout(database, unchanged)).toHaveLength(0);
    });
  }, 30_000);
});

describe("deleteAccount audit trail", () => {
  it("records a self-deletion that survives the account actually going", async () => {
    await withMigratedDatabase(async (database) => {
      await mkUser(database, { instanceRole: "admin" });
      const target = await mkUser(database);
      const targetEmail = `${target}@example.com`;

      await deleteAccount(target, database);
      // deleteAccount is the beforeDelete hook body: Better Auth drops the
      // `users` row itself right after it returns.
      await database.delete(users).where(eq(users.id, target));

      const [row] = await database
        .select()
        .from(adminAudit)
        .where(eq(adminAudit.targetEmail, targetEmail));
      expect(row).toMatchObject({
        action: "account_self_deleted",
        targetUserId: null,
        actorId: null,
        targetEmail,
        actorEmail: targetEmail,
      });
    });
  }, 30_000);
});
