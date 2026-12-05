import { createHash } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { instancePolicy } from "../../lib/instance-policy.js";
import { db } from "../index.js";
import { signinAttempts } from "../schema/signin-attempts.js";

const WINDOW_MS = 15 * 60_000;
const MINUTE_MS = 60_000;

/**
 * Failures inside the window beyond the instance's free allowance double the
 * lock from its base up to its maximum — 1, 2, 4 … 60 minutes at the defaults.
 * Read from the policy per failure, so a changed rule applies to the next one.
 */
export function lockAfter(failures: number, now: number): number | null {
  const { lockoutFreeFailures, lockoutBaseMinutes, lockoutMaxMinutes } =
    instancePolicy().access;
  if (failures <= lockoutFreeFailures) return null;
  return (
    now +
    Math.min(
      lockoutMaxMinutes * MINUTE_MS,
      lockoutBaseMinutes * MINUTE_MS * 2 ** (failures - lockoutFreeFailures - 1)
    )
  );
}

/**
 * `sha256(lowercased email)` — the table's key, so a row never spells out an
 * address in the clear and one for an account that doesn't exist looks no
 * different from one that does.
 */
function emailHashOf(email: string): string {
  return createHash("sha256").update(email.trim().toLowerCase()).digest("hex");
}

export type LockoutStatus =
  { locked: true; retryAfterSeconds: number } | { locked: false };

/** Whether `email` is currently locked, read before the password check ever runs. */
export async function checkLockout(email: string): Promise<LockoutStatus> {
  const [row] = await db
    .select({ lockedUntil: signinAttempts.lockedUntil })
    .from(signinAttempts)
    .where(eq(signinAttempts.emailHash, emailHashOf(email)))
    .limit(1);
  if (!row?.lockedUntil) return { locked: false };
  const remainingMs = row.lockedUntil.getTime() - Date.now();
  if (remainingMs <= 0) return { locked: false };
  return { locked: true, retryAfterSeconds: Math.ceil(remainingMs / 1000) };
}

/**
 * Records one failed sign-in for `email` and returns the lock it produced, if
 * any. Window expiry is measured from the later of `window_started_at` and the
 * last `locked_until`, so active backoff ladders escalate all the way to
 * `lockoutMaxMinutes` instead of resetting while the account is locked, while
 * a 15-minute quiet period after the last failure or lock expiry still starts
 * fresh at one. Computed atomically inside PostgreSQL's `ON CONFLICT DO UPDATE`
 * so concurrent first failures can never overwrite each other.
 */
export async function recordFailure(email: string): Promise<Date | null> {
  const emailHash = emailHashOf(email);
  const now = Date.now();
  const nowDate = new Date(now);
  const nowIso = nowDate.toISOString();
  const cutoffIso = new Date(now - WINDOW_MS).toISOString();
  const { lockoutFreeFailures, lockoutBaseMinutes, lockoutMaxMinutes } =
    instancePolicy().access;

  const firstLockMs = lockAfter(1, now);
  const firstLockedUntil = firstLockMs == null ? null : new Date(firstLockMs);

  const nowTs = sql`(${nowIso}::timestamptz AT TIME ZONE 'UTC')`;
  const cutoffTs = sql`(${cutoffIso}::timestamptz AT TIME ZONE 'UTC')`;
  const windowExpiredSql = sql`GREATEST(${signinAttempts.windowStartedAt}, COALESCE(${signinAttempts.lockedUntil}, ${signinAttempts.windowStartedAt})) <= ${cutoffTs}`;
  const nextFailuresSql = sql`(CASE WHEN ${windowExpiredSql} THEN 1 ELSE ${signinAttempts.failures} + 1 END)`;

  const [updated] = await db
    .insert(signinAttempts)
    .values({
      emailHash,
      failures: 1,
      windowStartedAt: nowDate,
      lockedUntil: firstLockedUntil,
    })
    .onConflictDoUpdate({
      target: signinAttempts.emailHash,
      set: {
        failures: nextFailuresSql,
        windowStartedAt: sql`CASE WHEN ${windowExpiredSql} THEN ${nowTs} ELSE ${signinAttempts.windowStartedAt} END`,
        lockedUntil: sql`CASE
          WHEN ${nextFailuresSql} <= ${lockoutFreeFailures} THEN NULL
          ELSE ${nowTs} + (LEAST(
            ${lockoutMaxMinutes}::double precision,
            ${lockoutBaseMinutes}::double precision * power(2, LEAST(${nextFailuresSql} - ${lockoutFreeFailures} - 1, 30))
          ) * interval '1 minute')
        END`,
      },
    })
    .returning({ lockedUntil: signinAttempts.lockedUntil });

  return updated?.lockedUntil ?? null;
}

/**
 * Clears `email`'s lockout row outright. Called on every successful sign-in,
 * and exported for the admin-issued reset link to call directly.
 */
export async function clearLockout(email: string): Promise<void> {
  await db
    .delete(signinAttempts)
    .where(eq(signinAttempts.emailHash, emailHashOf(email)));
}
