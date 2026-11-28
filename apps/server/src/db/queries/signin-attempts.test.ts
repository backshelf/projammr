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
});
