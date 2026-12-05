import { beforeEach, describe, expect, it, mock } from "bun:test";

mock.module("server-only", () => ({}));

const readCachedSessionCookie = mock();
const fetchSessionWithCookies = mock();
const getSession = mock();

mock.module("@/lib/auth-server", () => ({
  readCachedSessionCookie,
  fetchSessionWithCookies,
  authServerClient: { getSession },
}));

const { getCachedSession, getProxySession } = await import("./session");

beforeEach(() => {
  readCachedSessionCookie.mockReset();
  fetchSessionWithCookies.mockReset();
  getSession.mockReset();
});

describe("getCachedSession", () => {
  it("answers from the cookie without asking the API", async () => {
    readCachedSessionCookie.mockResolvedValue({
      user: { id: "user_1", isAnonymous: false },
      session: { id: "session_1" },
    });

    expect((await getCachedSession()).kind).toBe("member");
    expect(getSession).not.toHaveBeenCalled();
  });

  it("asks the API when there is no cookie", async () => {
    readCachedSessionCookie.mockResolvedValue(null);
    getSession.mockResolvedValue({ data: null, error: { status: 401 } });

    expect((await getCachedSession()).kind).toBe("signed-out");
  });

  // An unreachable API rejects rather than answering, which used to escape the
  // session read and take the whole page to the error boundary.
  it("reports a rejected read as unavailable rather than throwing", async () => {
    readCachedSessionCookie.mockResolvedValue(null);
    getSession.mockRejectedValue(new TypeError("fetch failed"));

    await expect(getCachedSession()).resolves.toEqual({ kind: "unavailable" });
  });
});

describe("getProxySession", () => {
  it("bypasses the versionless cookie cache when bypassCookieCache is true", async () => {
    readCachedSessionCookie.mockResolvedValue({
      user: { id: "user_1", isAnonymous: false },
      session: { id: "session_1" },
    });
    const clearCookie =
      "better-auth.session_data=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax";
    fetchSessionWithCookies.mockResolvedValue({
      fetched: { data: null, error: null },
      setCookies: [clearCookie],
    });

    const result = await getProxySession(
      new Headers({ cookie: "better-auth.session_data=stale" }),
      { bypassCookieCache: true }
    );

    expect(readCachedSessionCookie).not.toHaveBeenCalled();
    expect(fetchSessionWithCookies).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      session: { kind: "signed-out" },
      setCookies: [clearCookie],
    });
  });
});
