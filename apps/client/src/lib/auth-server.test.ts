import { afterEach, describe, expect, it, mock } from "bun:test";

mock.module("server-only", () => ({}));

let incomingHeaders = new Headers();
mock.module("next/headers", () => ({
  headers: async () => incomingHeaders,
}));

const originalFetch = globalThis.fetch;

const { authServerClient, fetchSessionWithCookies } =
  await import("./auth-server");

afterEach(() => {
  globalThis.fetch = originalFetch;
  incomingHeaders = new Headers();
});

describe("auth-server X-Forwarded-For and fetchSessionWithCookies", () => {
  it("forwards X-Forwarded-For and auth cookies in fetchSessionWithCookies and captures Set-Cookie", async () => {
    let capturedHeaders: Headers | undefined;
    globalThis.fetch = mock(async (_input: unknown, init?: RequestInit) => {
      capturedHeaders = new Headers(init?.headers);
      const resHeaders = new Headers();
      resHeaders.append(
        "set-cookie",
        "better-auth.session_data=fresh; Path=/; HttpOnly"
      );
      return new Response(
        JSON.stringify({
          user: { id: "u1", email: "a@b.test" },
          session: { id: "s1" },
        }),
        { status: 200, headers: resHeaders }
      );
    }) as unknown as typeof fetch;

    const reqHeaders = new Headers({
      Cookie:
        "better-auth.session_token=tok123; unrelated=drop; __Secure-better-auth.session_data=old",
      "X-Forwarded-For": "203.0.113.42",
    });

    const result = await fetchSessionWithCookies(reqHeaders);

    expect(capturedHeaders?.get("x-forwarded-for")).toBe("203.0.113.42");
    expect(capturedHeaders?.get("cookie")).toBe(
      "better-auth.session_token=tok123; __Secure-better-auth.session_data=old"
    );
    expect(result.fetched?.data?.user.id).toBe("u1");
    expect(result.setCookies).toEqual([
      "better-auth.session_data=fresh; Path=/; HttpOnly",
    ]);
  });

  it("clears stale session_data cookies when fetchSessionWithCookies receives 401", async () => {
    globalThis.fetch = mock(
      async () => new Response("Unauthorized", { status: 401 })
    ) as unknown as typeof fetch;

    const reqHeaders = new Headers({
      Cookie:
        "better-auth.session_data=stale; better-auth.session_token=revoked",
      "X-Forwarded-For": "198.51.100.7",
    });

    const result = await fetchSessionWithCookies(reqHeaders);
    expect(result.fetched).toEqual({ data: null, error: { status: 401 } });
    expect(result.setCookies).toContain(
      "better-auth.session_data=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax"
    );
  });

  it("forwards X-Forwarded-For and auth cookies on authServerClient requests", async () => {
    let capturedHeaders: Headers | undefined;
    const customFetchImpl = mock(async (input: unknown, init?: RequestInit) => {
      capturedHeaders = new Headers(
        init?.headers ?? (input instanceof Request ? input.headers : undefined)
      );
      return new Response(JSON.stringify(null), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as unknown as typeof fetch;

    incomingHeaders = new Headers({
      Cookie: "better-auth.session_token=abc; theme=dark",
      "X-Forwarded-For": "192.0.2.99",
    });

    await authServerClient.getSession({
      fetchOptions: { customFetchImpl },
    });

    expect(capturedHeaders?.get("x-forwarded-for")).toBe("192.0.2.99");
    expect(capturedHeaders?.get("cookie")).toBe(
      "better-auth.session_token=abc"
    );
  });
});
