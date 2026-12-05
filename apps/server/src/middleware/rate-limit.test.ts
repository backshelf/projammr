import { Hono } from "hono";
import { requestId, type RequestIdVariables } from "hono/request-id";
import { afterEach, describe, expect, it, mock, spyOn } from "bun:test";
import { jsonErrorHandler } from "../lib/http.js";
import {
  MAX_BUCKETS,
  rateLimit,
  spendToken,
  sweepIdleBuckets,
  takeToken,
} from "./rate-limit.js";
import { app } from "../app.js";
import {
  authUrl,
  baseUrl,
  cookieHeaders,
  signUpAndSignIn,
} from "../test/fixtures.js";
import {
  restoreInstancePolicy,
  stubInstancePolicy,
} from "../test/instance-policy.js";

function meteredApp(options: { burst: number; perMinute: number }) {
  stubInstancePolicy({ rateLimits: { moves: options } });
  const testApp = new Hono();
  testApp.use("/work", rateLimit("moves"));
  testApp.get("/work", (c) => c.text("ok"));
  testApp.onError(jsonErrorHandler);
  return testApp;
}

const callerEnv = (ip: string) => ({
  requestIP: () => ({ address: ip, family: "IPv4" as const }),
});

afterEach(() => {
  mock.restore();
  restoreInstancePolicy();
});

describe("rateLimit", () => {
  it("enforces burst, returns 429 envelope with Retry-After, and refills on schedule", async () => {
    const testApp = meteredApp({ burst: 3, perMinute: 30 });
    const now = spyOn(Date, "now").mockReturnValue(1_000_000);
    const ip1 = callerEnv("10.0.0.1");

    for (let i = 0; i < 3; i += 1) {
      expect((await testApp.request("/work", {}, ip1)).status).toBe(200);
    }

    const refused = await testApp.request("/work", {}, ip1);
    expect(refused.status).toBe(429);
    expect(refused.headers.get("Retry-After")).toBe("2");
    expect(await refused.json()).toMatchObject({ error: "Too many requests" });

    now.mockReturnValue(1_002_000);
    expect((await testApp.request("/work", {}, ip1)).status).toBe(200);
    expect((await testApp.request("/work", {}, ip1)).status).toBe(429);
  });

  it("meters each caller separately and ignores spoofed X-Forwarded-For when TRUSTED_PROXY_HOPS is 0", async () => {
    const testApp = meteredApp({ burst: 1, perMinute: 1 });
    spyOn(Date, "now").mockReturnValue(1_000_000);

    const ip2 = callerEnv("10.0.0.2");
    const ip3 = callerEnv("10.0.0.3");
    expect((await testApp.request("/work", {}, ip2)).status).toBe(200);
    expect((await testApp.request("/work", {}, ip2)).status).toBe(429);
    expect((await testApp.request("/work", {}, ip3)).status).toBe(200);

    expect(
      (
        await testApp.request("/work", {
          headers: { "X-Forwarded-For": "1.1.1.1" },
        })
      ).status
    ).toBe(200);
    expect(
      (
        await testApp.request("/work", {
          headers: { "X-Forwarded-For": "2.2.2.2" },
        })
      ).status
    ).toBe(429);
  });
});

describe("takeToken and spendToken", () => {
  it("isolates named buckets per caller and adapts immediately to lowered burst or rate changes", () => {
    const now = spyOn(Date, "now").mockReturnValue(3_000_000);
    stubInstancePolicy({
      rateLimits: {
        moves: { burst: 10, perMinute: 60 },
        "bulk-moves": { burst: 1, perMinute: 60 },
      },
    });

    expect(takeToken("bulk-moves", "same-caller")).toBe(true);
    expect(takeToken("bulk-moves", "same-caller")).toBe(false);
    expect(takeToken("moves", "same-caller")).toBe(true);

    // Lowering burst clamps remaining tokens.
    expect(takeToken("moves", "lowered")).toBe(true);
    stubInstancePolicy({ rateLimits: { moves: { burst: 2, perMinute: 1 } } });
    expect(takeToken("moves", "lowered")).toBe(true);
    expect(takeToken("moves", "lowered")).toBe(true);
    expect(takeToken("moves", "lowered")).toBe(false);

    // Lowered refill rate takes effect on next check.
    now.mockReturnValue(3_001_000);
    expect(takeToken("moves", "lowered")).toBe(false);
  });

  it("spendToken returns 429 envelope with requestId and Retry-After when empty", async () => {
    spyOn(Date, "now").mockReturnValue(8_000_000);
    stubInstancePolicy({ rateLimits: { moves: { burst: 1, perMinute: 30 } } });

    const testApp = new Hono<{ Variables: RequestIdVariables }>();
    testApp.use("*", requestId());
    testApp.post("/spend", (c) => {
      spendToken("moves", "spend-caller");
      return c.text("ok");
    });
    testApp.onError(jsonErrorHandler);

    expect((await testApp.request("/spend", { method: "POST" })).status).toBe(
      200
    );
    const refused = await testApp.request("/spend", { method: "POST" });
    expect(refused.status).toBe(429);
    expect(refused.headers.get("Retry-After")).toBe("2");
    const body = (await refused.json()) as {
      error: string;
      requestId?: string;
    };
    expect(body.error).toBe("Too many requests");
    expect(typeof body.requestId).toBe("string");
    expect(body.requestId!.length).toBeGreaterThan(0);
  });

  it("caps tracked buckets with LRU eviction at MAX_BUCKETS", () => {
    const start = 200_000_000;
    spyOn(Date, "now").mockReturnValue(start);
    stubInstancePolicy({ rateLimits: { moves: { burst: 1, perMinute: 1 } } });

    // Exhaust two callers: oldest is never touched again, recent is refreshed mid-fill.
    expect(takeToken("moves", "lru-oldest")).toBe(true);
    expect(takeToken("moves", "lru-oldest")).toBe(false);
    expect(takeToken("moves", "lru-recent")).toBe(true);
    expect(takeToken("moves", "lru-recent")).toBe(false);

    for (let i = 0; i < MAX_BUCKETS; i += 1) {
      if (i === Math.floor(MAX_BUCKETS / 2)) {
        // Touching lru-recent refreshes its recency while still exhausted.
        expect(takeToken("moves", "lru-recent")).toBe(false);
      }
      expect(takeToken("moves", `lru-filler-${i}`)).toBe(true);
    }

    // lru-oldest was evicted (gets a fresh burst), while lru-recent stayed retained.
    expect(takeToken("moves", "lru-recent")).toBe(false);
    expect(takeToken("moves", "lru-oldest")).toBe(true);
  });
});

describe("sweepIdleBuckets", () => {
  it("evicts fully-refilled idle buckets and retains idle buckets that still owe refill", () => {
    const start = 100_000_000;
    sweepIdleBuckets(start);
    const now = spyOn(Date, "now").mockReturnValue(start);

    stubInstancePolicy({
      rateLimits: {
        moves: { burst: 5, perMinute: 10 },
        "bulk-moves": { burst: 100, perMinute: 1 },
      },
    });

    expect(takeToken("moves", "idle-evict")).toBe(true);
    for (let i = 0; i < 100; i += 1) {
      expect(takeToken("bulk-moves", "slow-refill")).toBe(true);
    }

    expect(sweepIdleBuckets(start + 30 * 60_000)).toBe(0);
    // At 61m, moves has refilled to 5 (evicted) while bulk-moves only has 61/100 (retained).
    expect(sweepIdleBuckets(start + 61 * 60_000)).toBe(1);

    now.mockReturnValue(start + 61 * 60_000);
    for (let i = 0; i < 61; i += 1) {
      expect(takeToken("bulk-moves", "slow-refill")).toBe(true);
    }
    expect(takeToken("bulk-moves", "slow-refill")).toBe(false);
  });
});

describe("auth rate limiting", () => {
  it("does not meter the session read", async () => {
    for (let i = 0; i < 100; i += 1) {
      const res = await app.request(`${baseUrl}${authUrl}/get-session`);
      expect(res.status).not.toBe(429);
    }
  });

  it("meters sign-in, sign-up, and guest sign-in on their configured address buckets", async () => {
    for (let i = 0; i < 10; i += 1) {
      const res = await app.request(`${baseUrl}${authUrl}/sign-in/email`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: `nobody-${crypto.randomUUID()}@example.com`,
          password: "not-the-password",
        }),
      });
      expect(res.status).not.toBe(429);
    }
    expect(
      (
        await app.request(`${baseUrl}${authUrl}/sign-in/email`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email: `nobody-${crypto.randomUUID()}@example.com`,
            password: "not-the-password",
          }),
        })
      ).status
    ).toBe(429);

    for (let i = 0; i < 5; i += 1) {
      const res = await app.request(`${baseUrl}${authUrl}/sign-up/email`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: `rate-limit-signup-${crypto.randomUUID()}@example.com`,
          password: "password123",
          name: "Rate Limit Signup",
        }),
      });
      expect(res.status).not.toBe(429);
    }
    expect(
      (
        await app.request(`${baseUrl}${authUrl}/sign-up/email`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email: `rate-limit-signup-${crypto.randomUUID()}@example.com`,
            password: "password123",
            name: "Rate Limit Signup",
          }),
        })
      ).status
    ).toBe(429);

    for (let i = 0; i < 5; i += 1) {
      const res = await app.request(`${baseUrl}${authUrl}/sign-in/anonymous`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      });
      expect(res.status).not.toBe(429);
    }
    expect(
      (
        await app.request(`${baseUrl}${authUrl}/sign-in/anonymous`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
        })
      ).status
    ).toBe(429);
  });

  it("meters change-password, change-email, delete-user, request-password-reset, and send-verification-email", async () => {
    const expectThrottled = async (
      burst: number,
      send: () => Response | Promise<Response>
    ) => {
      for (let i = 0; i < burst; i += 1) {
        expect((await send()).status).not.toBe(429);
      }
      const refused = await send();
      expect(refused.status).toBe(429);
      expect(Number(refused.headers.get("Retry-After"))).toBeGreaterThanOrEqual(
        1
      );
    };

    const pwActor = await signUpAndSignIn("Rate Limit Change Password");
    await expectThrottled(5, () =>
      app.request(`${baseUrl}${authUrl}/change-password`, {
        method: "POST",
        headers: cookieHeaders(pwActor.cookie),
        body: JSON.stringify({
          currentPassword: "wrong-password",
          newPassword: "new-password-123",
        }),
      })
    );

    const emailActor = await signUpAndSignIn("Rate Limit Change Email");
    await expectThrottled(5, () =>
      app.request(`${baseUrl}${authUrl}/change-email`, {
        method: "POST",
        headers: cookieHeaders(emailActor.cookie),
        body: JSON.stringify({
          newEmail: `changed-${crypto.randomUUID()}@example.com`,
        }),
      })
    );

    const deleteActor = await signUpAndSignIn("Rate Limit Delete User");
    await expectThrottled(5, () =>
      app.request(`${baseUrl}${authUrl}/delete-user`, {
        method: "POST",
        headers: cookieHeaders(deleteActor.cookie),
        body: JSON.stringify({ password: "wrong-password" }),
      })
    );

    const resetCaller = callerEnv(crypto.randomUUID());
    await expectThrottled(5, () =>
      app.request(
        `${baseUrl}${authUrl}/request-password-reset`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email: `reset-${crypto.randomUUID()}@example.com`,
          }),
        },
        resetCaller
      )
    );

    const verifyCaller = callerEnv(crypto.randomUUID());
    await expectThrottled(5, () =>
      app.request(
        `${baseUrl}${authUrl}/send-verification-email`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email: `verify-${crypto.randomUUID()}@example.com`,
          }),
        },
        verifyCaller
      )
    );
  });
});
