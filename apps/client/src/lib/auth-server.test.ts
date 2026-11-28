import { beforeEach, describe, expect, it, mock } from "bun:test";

mock.module("server-only", () => ({}));

let requestHeaders = new Headers();
mock.module("next/headers", () => ({ headers: async () => requestHeaders }));

const getCookieCache = mock<
  (headers: Headers, config: { isSecure?: boolean }) => Promise<unknown>
>(async () => null);
mock.module("better-auth/cookies", () => ({ getCookieCache }));

process.env.BETTER_AUTH_SECRET ??= "test-secret";

const { readCachedSessionCookie } = await import("./auth-server");

beforeEach(() => {
  getCookieCache.mockReset();
  getCookieCache.mockResolvedValue(null);
});

async function isSecureFor(init: Record<string, string>) {
  getCookieCache.mockClear();
  requestHeaders = new Headers({
    cookie: "better-auth.session_data=x",
    ...init,
  });
  await readCachedSessionCookie();
  return getCookieCache.mock.calls[0]![1].isSecure;
}

describe("readCachedSessionCookie", () => {
  it("uses the __Secure- cookie name only when x-forwarded-proto is https", async () => {
    expect(await isSecureFor({ "x-forwarded-proto": "https" })).toBe(true);
    expect(await isSecureFor({ "x-forwarded-proto": "http" })).toBe(false);
    expect(await isSecureFor({ host: "app.example.com" })).toBe(false);
  });

  it("returns the verified session or null when absent/invalid", async () => {
    const session = { user: { id: "user_1" }, session: { id: "session_1" } };
    getCookieCache.mockResolvedValueOnce(session);
    expect<unknown>(await readCachedSessionCookie()).toBe(session);
    expect(await readCachedSessionCookie()).toBeNull();
  });
});
