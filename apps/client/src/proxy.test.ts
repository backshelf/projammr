import { beforeEach, describe, expect, it, mock } from "bun:test";
import {
  getRewrittenUrl,
  isRewrite,
  unstable_doesMiddlewareMatch,
} from "next/experimental/testing/server";
import { NextRequest, type NextResponse } from "next/server";

mock.module("server-only", () => ({}));

const getProxySession = mock();
const isSignedOut = mock();
mock.module("@/lib/session", () => ({ getProxySession, isSignedOut }));

const INTERNAL_API_URL = "http://api.internal:8080";
process.env.INTERNAL_API_URL = INTERNAL_API_URL;

const { proxy, config } = await import("./proxy");

beforeEach(() => {
  getProxySession.mockReset();
  isSignedOut.mockReset();
});

function requestFor(path: string, headers: Record<string, string> = {}) {
  return new NextRequest(`http://localhost:3000${path}`, { headers });
}

/** A browser loading a page, as opposed to the router fetching one. */
const PAGE_LOAD = { accept: "text/html,application/xhtml+xml" };

function forwardedFor(res: Response | undefined): string | null {
  return res?.headers.get("x-middleware-request-x-forwarded-for") ?? null;
}

function forwardedTo(res: NextResponse | undefined): string | null {
  expect(res && isRewrite(res)).toBe(true);
  return getRewrittenUrl(res!);
}

describe("proxy", () => {
  it("forwards /api and /.well-known with query intact, skipping the session gate, without matching /apiary", async () => {
    isSignedOut.mockReturnValue(true);

    expect(
      forwardedTo(await proxy(requestFor("/api/projects?limit=5&cursor=a%2Fb")))
    ).toBe(`${INTERNAL_API_URL}/api/projects?limit=5&cursor=a%2Fb`);
    expect(forwardedTo(await proxy(requestFor("/api")))).toBe(
      `${INTERNAL_API_URL}/api`
    );
    expect(
      forwardedTo(
        await proxy(requestFor("/.well-known/oauth-authorization-server"))
      )
    ).toBe(`${INTERNAL_API_URL}/.well-known/oauth-authorization-server`);
    expect(getProxySession).not.toHaveBeenCalled();

    for (const url of ["/api/assets/upload", "/api", "/.well-known/x"]) {
      expect(
        unstable_doesMiddlewareMatch({ config, nextConfig: {}, url })
      ).toBe(true);
    }

    getProxySession.mockResolvedValue({
      session: { kind: "member" },
      setCookies: [],
    });
    isSignedOut.mockReturnValue(false);
    expect(await proxy(requestFor("/apiary"))).toBeUndefined();
  });

  // The server reads the rightmost entry (`TRUSTED_PROXY_HOPS = 1`), so a hop
  // added here would move the real caller on paths coming through Next.
  it("preserves x-forwarded-for chains unchanged and adds no header when absent", async () => {
    expect(forwardedFor(await proxy(requestFor("/api/health")))).toBeNull();
    expect(
      forwardedFor(
        await proxy(
          requestFor("/api/assets/upload", {
            "x-forwarded-for": "9.9.9.9, 203.0.113.5",
          })
        )
      )
    ).toBe("9.9.9.9, 203.0.113.5");
    expect(
      forwardedFor(
        await proxy(
          requestFor("/.well-known/oauth-protected-resource", {
            "x-forwarded-for": "203.0.113.5",
          })
        )
      )
    ).toBe("203.0.113.5");
  });

  it("redirects signed-out visitors to /sign-in with their deep link and lets members through", async () => {
    getProxySession.mockResolvedValue({
      session: { kind: "signed-out" },
      setCookies: [],
    });
    isSignedOut.mockReturnValue(true);
    const redirected = await proxy(requestFor("/project/1/track/7?view=board"));
    expect(redirected?.status).toBe(307);
    const location = new URL(redirected!.headers.get("location")!);
    expect(location.pathname).toBe("/sign-in");
    expect(location.searchParams.get("next")).toBe(
      "/project/1/track/7?view=board"
    );
    expect(redirected!.headers.getSetCookie()).toEqual([]);

    getProxySession.mockResolvedValue({
      session: { kind: "member" },
      setCookies: [],
    });
    isSignedOut.mockReturnValue(false);
    expect(
      await proxy(requestFor("/project/1", { cookie: "currentProject=1" }))
    ).toBeUndefined();
    expect(await proxy(requestFor("/projects"))).toBeUndefined();
  });

  it("sets currentProject cookie on canonical /project/:id routes when missing or different and forwards it to RSC", async () => {
    getProxySession.mockResolvedValue({
      session: { kind: "member" },
      setCookies: [],
    });
    isSignedOut.mockReturnValue(false);

    const fresh = await proxy(requestFor("/project/42/track/9", PAGE_LOAD));
    expect(fresh).toBeDefined();
    expect(fresh!.headers.getSetCookie()).toEqual([
      "currentProject=42; Path=/; SameSite=Lax",
    ]);
    expect(fresh!.headers.get("x-middleware-request-cookie")).toBe(
      "currentProject=42"
    );

    const switched = await proxy(
      requestFor("/project/42", {
        ...PAGE_LOAD,
        cookie: "sidebar_state=true; currentProject=7",
      })
    );
    expect(switched).toBeDefined();
    expect(switched!.headers.getSetCookie()).toEqual([
      "currentProject=42; Path=/; SameSite=Lax",
    ]);
    expect(switched!.headers.get("x-middleware-request-cookie")).toBe(
      "sidebar_state=true; currentProject=42"
    );

    // Non-canonical ids and static segments under /project never set the cookie.
    expect(await proxy(requestFor("/project/new"))).toBeUndefined();
    expect(await proxy(requestFor("/project/01"))).toBeUndefined();
    expect(await proxy(requestFor("/project/abc"))).toBeUndefined();
  });

  it("renders a hovered project's prefetch for that project without making it the current one", async () => {
    getProxySession.mockResolvedValue({
      session: { kind: "member" },
      setCookies: [],
    });
    isSignedOut.mockReturnValue(false);

    const fetched = await proxy(
      requestFor("/project/42", { accept: "*/*", cookie: "currentProject=7" })
    );
    expect(fetched!.headers.getSetCookie()).toEqual([]);
    expect(fetched!.headers.get("x-middleware-request-cookie")).toBe(
      "currentProject=42"
    );
  });

  it("propagates refreshed session cookies alongside currentProject to both the RSC request and the browser response", async () => {
    const refreshed =
      "__Secure-better-auth.session_data=fresh-token; Path=/; HttpOnly; Secure; Max-Age=300";
    getProxySession.mockResolvedValue({
      session: { kind: "member" },
      setCookies: [refreshed],
    });
    isSignedOut.mockReturnValue(false);

    const res = await proxy(
      requestFor("/project/1", {
        ...PAGE_LOAD,
        cookie:
          "__Secure-better-auth.session_token=abc; __Secure-better-auth.session_data=stale-token",
      })
    );

    expect(res).toBeDefined();
    expect(res!.headers.getSetCookie()).toEqual([
      refreshed,
      "currentProject=1; Path=/; SameSite=Lax",
    ]);
    expect(res!.headers.get("x-middleware-request-cookie")).toBe(
      "__Secure-better-auth.session_token=abc; __Secure-better-auth.session_data=fresh-token; currentProject=1"
    );
  });

  it("bypasses the versionless cookie cache on /settings/instance* and /admin* routes", async () => {
    getProxySession.mockResolvedValue({
      session: { kind: "member" },
      setCookies: [],
    });
    isSignedOut.mockReturnValue(false);

    for (const path of [
      "/settings/instance",
      "/settings/instance/access",
      "/admin",
      "/admin/users",
    ]) {
      getProxySession.mockClear();
      await proxy(requestFor(path));
      expect(getProxySession).toHaveBeenCalledTimes(1);
      expect(getProxySession.mock.calls[0]![1]).toEqual({
        bypassCookieCache: true,
      });
    }

    getProxySession.mockClear();
    await proxy(requestFor("/project/1", { cookie: "currentProject=1" }));
    expect(getProxySession.mock.calls[0]![1]).toEqual({
      bypassCookieCache: false,
    });
  });

  it("attaches cookie-clearing Set-Cookie headers when redirecting a revoked session to /sign-in", async () => {
    const clearHeader =
      "__Secure-better-auth.session_data=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax";
    getProxySession.mockResolvedValue({
      session: { kind: "signed-out" },
      setCookies: [clearHeader],
    });
    isSignedOut.mockReturnValue(true);

    const redirected = await proxy(
      requestFor("/settings/instance/access", {
        cookie: "__Secure-better-auth.session_data=stale-token",
      })
    );

    expect(redirected?.status).toBe(307);
    const location = new URL(redirected!.headers.get("location")!);
    expect(location.pathname).toBe("/sign-in");
    expect(location.searchParams.get("next")).toBe("/settings/instance/access");
    expect(redirected!.headers.getSetCookie()).toEqual([clearHeader]);
  });
});
