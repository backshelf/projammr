import { beforeEach, describe, expect, it, mock } from "bun:test";

class RedirectError extends Error {
  constructor(readonly url: string) {
    super(`NEXT_REDIRECT ${url}`);
  }
}

mock.module("server-only", () => ({}));

const navigation = await import("next/navigation");
mock.module("next/navigation", () => ({
  ...navigation,
  redirect: (url: string) => {
    throw new RedirectError(url);
  },
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

const getCachedSession = mock();
const sessionState = await import("@/lib/session-state");
mock.module("@/lib/session", () => ({
  ...sessionState,
  getCachedSession,
}));

const cachedMe = mock();
const cachedInstance = mock();
const serverData = await import("@/lib/server-data");
mock.module("@/lib/server-data", () => ({
  ...serverData,
  cachedMe,
  cachedInstance,
}));

const cachedFormatters = mock();
mock.module("@/lib/formatters", () => ({
  cachedFormatters,
}));

const getMyHeatmap = mock();
mock.module("@/actions/me", () => ({
  getMe: mock(),
  getMyProjects: mock(),
  getMyHeatmap,
}));

const Page = (await import("./page")).default;

const memberSession = {
  kind: "member" as const,
  user: {
    id: "u1",
    name: "Ada",
    email: "ada@example.com",
    emailVerified: true,
    isAnonymous: false,
  },
  session: { id: "s1" },
};

beforeEach(() => {
  getCachedSession.mockReset();
  cachedMe.mockReset();
  cachedInstance.mockReset();
  cachedFormatters.mockReset();
  getMyHeatmap.mockReset();
});

describe("the profile page", () => {
  it("starts session, account, formatters, and instance reads in one parallel batch", async () => {
    const sessionD = deferred<typeof memberSession>();
    const meD = deferred<{ id: string }>();
    const formattersD = deferred<{ timeZone: string }>();
    const instanceD = deferred<{
      emailEnabled: boolean;
      selfDeletion: boolean;
      passwordMinLength: number;
      passwordMaxLength: number;
    }>();

    getCachedSession.mockReturnValue(sessionD.promise);
    cachedMe.mockReturnValue(meD.promise);
    cachedFormatters.mockReturnValue(formattersD.promise);
    cachedInstance.mockReturnValue(instanceD.promise);
    getMyHeatmap.mockResolvedValue([]);

    const renderPromise = Page();

    // All initial reads start before any resolves.
    expect(getCachedSession).toHaveBeenCalledTimes(1);
    expect(cachedMe).toHaveBeenCalledTimes(1);
    expect(cachedFormatters).toHaveBeenCalledTimes(1);
    expect(cachedInstance).toHaveBeenCalledTimes(1);

    sessionD.resolve(memberSession);
    meD.resolve({ id: "u1" });
    formattersD.resolve({ timeZone: "UTC" });
    instanceD.resolve({
      emailEnabled: true,
      selfDeletion: true,
      passwordMinLength: 8,
      passwordMaxLength: 128,
    });

    await expect(renderPromise).resolves.toBeTruthy();
    expect(getMyHeatmap).toHaveBeenCalledTimes(1);
  });

  it("redirects unauthenticated callers to /", async () => {
    getCachedSession.mockResolvedValue({ kind: "signed-out" });
    cachedMe.mockResolvedValue({ error: "Unauthorized", status: 401 });
    cachedFormatters.mockResolvedValue({ timeZone: "UTC" });
    cachedInstance.mockResolvedValue({ error: "Unavailable", status: 503 });
    getMyHeatmap.mockResolvedValue({ error: "Unauthorized", status: 401 });

    await expect(Page()).rejects.toEqual(new RedirectError("/"));
  });
});
