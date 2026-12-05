import { afterEach, describe, expect, it, mock, spyOn } from "bun:test";
import {
  restoreInstancePolicy,
  stubInstancePolicy,
} from "../../test/instance-policy.js";
import { checkLockout, lockAfter, recordFailure } from "./signin-attempts.js";

const testEmail = () => `lockout-${crypto.randomUUID()}@example.com`;

afterEach(() => {
  mock.restore();
  restoreInstancePolicy();
});

describe("signin lockout", () => {
  it("doubles lock duration past free failures up to the configured cap", () => {
    const now = 1_700_000_000_000;
    expect(lockAfter(5, now)).toBeNull();
    expect(lockAfter(6, now)).toBe(now + 60_000);
    expect(lockAfter(7, now)).toBe(now + 120_000);
    expect(lockAfter(20, now)).toBe(now + 60 * 60_000);

    stubInstancePolicy({
      access: {
        lockoutFreeFailures: 2,
        lockoutBaseMinutes: 5,
        lockoutMaxMinutes: 12,
      },
    });
    expect(lockAfter(2, now)).toBeNull();
    expect(lockAfter(3, now)).toBe(now + 5 * 60_000);
    expect(lockAfter(5, now)).toBe(now + 12 * 60_000);
  });

  it("starts a fresh failure window once 15 minutes have elapsed since the first failure", async () => {
    const email = testEmail();
    const now = spyOn(Date, "now").mockReturnValue(1_700_000_000_000);
    for (let i = 0; i < 6; i += 1) await recordFailure(email);
    expect((await checkLockout(email)).locked).toBe(true);

    now.mockReturnValue(1_700_000_000_000 + 16 * 60_000);
    expect(await recordFailure(email)).toBeNull();
    expect((await checkLockout(email)).locked).toBe(false);
  });

  it("escalates locks through 1m -> 2m -> 4m -> 8m -> 16m -> 32m -> 60m at default settings", async () => {
    const email = testEmail();
    let t = 1_700_000_000_000;
    const now = spyOn(Date, "now").mockImplementation(() => t);

    // First 5 failures are free.
    for (let i = 0; i < 5; i += 1) {
      expect(await recordFailure(email)).toBeNull();
      expect((await checkLockout(email)).locked).toBe(false);
    }

    const expectedMinutes = [1, 2, 4, 8, 16, 32, 60, 60];
    for (const mins of expectedMinutes) {
      const lockedUntil = await recordFailure(email);
      expect(lockedUntil?.getTime()).toBe(t + mins * 60_000);

      const whileLocked = await checkLockout(email);
      expect(whileLocked.locked).toBe(true);

      // Advance just past lock expiry; window must NOT reset while actively locked.
      t = lockedUntil!.getTime() + 1_000;
      expect((await checkLockout(email)).locked).toBe(false);
    }

    // After a full 15-minute quiet period past the last lock expiry, the window resets.
    t += 15 * 60_000;
    expect(await recordFailure(email)).toBeNull();
    expect(now).toHaveBeenCalled();
  });

  it("counts concurrent first failures atomically without undercounting", async () => {
    const email = testEmail();
    spyOn(Date, "now").mockReturnValue(1_700_000_000_000);
    stubInstancePolicy({
      access: {
        lockoutFreeFailures: 1,
        lockoutBaseMinutes: 1,
        lockoutMaxMinutes: 60,
      },
    });

    const results = await Promise.all([
      recordFailure(email),
      recordFailure(email),
    ]);
    const locked = results.filter((d) => d !== null);
    expect(locked).toHaveLength(1);
    expect((await checkLockout(email)).locked).toBe(true);
  });
});
