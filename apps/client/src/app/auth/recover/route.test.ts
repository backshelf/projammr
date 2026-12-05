import { beforeEach, describe, expect, it, mock } from "bun:test";
import { NextRequest } from "next/server";

mock.module("server-only", () => ({}));

const fetchSessionWithCookies = mock();
mock.module("@/lib/auth-server", () => ({ fetchSessionWithCookies }));

const { GET } = await import("./route");

beforeEach(() => {
  fetchSessionWithCookies.mockReset();
});

function requestFor(path: string, cookie?: string) {
  return new NextRequest(`http://localhost:3000${path}`, {
    headers: cookie ? { cookie } : undefined,
  });
}

describe("GET /auth/recover", () => {
  it("clears stale session_data cookies and redirects to /sign-in when the live API reports a revoked session", async () => {
    const clearCookie =
      "better-auth.session_data=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax";
    fetchSessionWithCookies.mockResolvedValue({
      fetched: { data: null, error: null },
      setCookies: [clearCookie],
    });

    const res = await GET(
      requestFor(
        "/auth/recover?next=%2Fproject%2F1",
        "better-auth.session_data=stale"
      )
    );

    expect(res.status).toBe(307);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const location = new URL(res.headers.get("location")!);
    expect(location.pathname).toBe("/sign-in");
    expect(location.searchParams.get("next")).toBe("/project/1");
    expect(res.headers.getSetCookie()).toEqual([clearCookie]);
  });

  it("forwards refreshed cookies and returns to safe next when the session was updated on the server", async () => {
    const refreshed =
      "better-auth.session_data=fresh; Path=/; HttpOnly; Max-Age=300";
    fetchSessionWithCookies.mockResolvedValue({
      fetched: {
        data: {
          user: { id: "u1", isAnonymous: false },
          session: { id: "s1" },
        },
        error: null,
      },
      setCookies: [refreshed],
    });

    const res = await GET(requestFor("/auth/recover?next=%2Fprofile"));
    expect(res.status).toBe(307);
    expect(new URL(res.headers.get("location")!).pathname).toBe("/profile");
    expect(res.headers.getSetCookie()).toEqual([refreshed]);
  });

  it("sanitizes unsafe next targets and avoids looping back to the same route when no cookie was refreshed", async () => {
    fetchSessionWithCookies.mockResolvedValue({
      fetched: {
        data: {
          user: { id: "u1", isAnonymous: false },
          session: { id: "s1" },
        },
        error: null,
      },
      setCookies: [],
    });

    const sameRoute = await GET(
      requestFor("/auth/recover?next=%2Fproject%2F1")
    );
    expect(new URL(sameRoute.headers.get("location")!).pathname).toBe("/");

    fetchSessionWithCookies.mockResolvedValue({
      fetched: { data: null, error: { status: 401 } },
      setCookies: [],
    });

    const unsafe = await GET(
      requestFor("/auth/recover?next=https%3A%2F%2Fevil.example")
    );
    const location = new URL(unsafe.headers.get("location")!);
    expect(location.pathname).toBe("/sign-in");
    expect(location.searchParams.get("next")).toBeNull();
  });
});
