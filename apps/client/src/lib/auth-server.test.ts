import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import { stubGlobal, unstubAllGlobals } from "@workspace/test/globals";

mock.module("server-only", () => ({}));

let requestHeaders = new Headers();
mock.module("next/headers", () => ({ headers: async () => requestHeaders }));

const getCookieCache = mock<
  (headers: Headers, config: { isSecure?: boolean }) => Promise<unknown>
>(async () => null);
mock.module("better-auth/cookies", () => ({ getCookieCache }));

process.env.BETTER_AUTH_SECRET ??= "test-secret";

const { readCachedSessionCookie, fetchSessionWithCookies } =
  await import("./auth-server");

beforeEach(() => {
  getCookieCache.mockReset();
  getCookieCache.mockResolvedValue(null);
});

afterEach(() => {
  unstubAllGlobals();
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

describe("fetchSessionWithCookies", () => {
  it("clears stale session_data cookies when /api/auth/get-session returns null or 401", async () => {
    stubGlobal(
      "fetch",
      mock(async () => new Response("null", { status: 200 }))
    );

    const nullRes = await fetchSessionWithCookies(
      new Headers({
        cookie:
          "better-auth.session_token=tok; __Secure-better-auth.session_data=stale",
      })
    );
    expect(nullRes.fetched).toEqual({ data: null, error: null });
    expect(nullRes.setCookies).toEqual([
      "__Secure-better-auth.session_data=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax",
    ]);

    stubGlobal(
      "fetch",
      mock(async () => new Response("unauthorized", { status: 401 }))
    );

    const unauthRes = await fetchSessionWithCookies(
      new Headers({
        cookie: "better-auth.session_data=stale",
      })
    );
    expect(unauthRes.fetched).toEqual({ data: null, error: { status: 401 } });
    expect(unauthRes.setCookies).toEqual([
      "better-auth.session_data=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax",
    ]);
  });

  it("does not clear cookies on 500 errors or when no session_data cookie was sent", async () => {
    stubGlobal(
      "fetch",
      mock(async () => new Response("error", { status: 500 }))
    );

    const errRes = await fetchSessionWithCookies(
      new Headers({ cookie: "better-auth.session_data=stale" })
    );
    expect(errRes.fetched).toEqual({ data: null, error: { status: 500 } });
    expect(errRes.setCookies).toEqual([]);

    stubGlobal(
      "fetch",
      mock(async () => new Response("null", { status: 200 }))
    );
    const anonRes = await fetchSessionWithCookies(new Headers());
    expect(anonRes.setCookies).toEqual([]);
  });
});
