import { beforeEach, describe, expect, it, mock } from "bun:test";
import {
  getRewrittenUrl,
  isRewrite,
  unstable_doesMiddlewareMatch,
} from "next/experimental/testing/server";
import { NextRequest, type NextResponse } from "next/server";

mock.module("server-only", () => ({}));

const getCachedSession = mock();
const isSignedOut = mock();
mock.module("@/lib/session", () => ({ getCachedSession, isSignedOut }));

const INTERNAL_API_URL = "http://api.internal:8080";
process.env.INTERNAL_API_URL = INTERNAL_API_URL;

const { proxy, config } = await import("./proxy");

beforeEach(() => {
  getCachedSession.mockReset();
  isSignedOut.mockReset();
});

function requestFor(path: string, headers: Record<string, string> = {}) {
  return new NextRequest(`http://localhost:3000${path}`, { headers });
}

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
    expect(getCachedSession).not.toHaveBeenCalled();

    for (const url of ["/api/assets/upload", "/api", "/.well-known/x"]) {
      expect(
        unstable_doesMiddlewareMatch({ config, nextConfig: {}, url })
      ).toBe(true);
    }

    getCachedSession.mockResolvedValue({ kind: "member" });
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

  it("redirects signed-out visitors on gated pages and lets members through", async () => {
    getCachedSession.mockResolvedValue({ kind: "signed-out" });
    isSignedOut.mockReturnValue(true);
    const redirected = await proxy(requestFor("/project/1"));
    expect(redirected?.status).toBe(307);
    expect(new URL(redirected!.headers.get("location")!).pathname).toBe("/");

    getCachedSession.mockResolvedValue({ kind: "member" });
    isSignedOut.mockReturnValue(false);
    expect(await proxy(requestFor("/project/1"))).toBeUndefined();
  });
});
