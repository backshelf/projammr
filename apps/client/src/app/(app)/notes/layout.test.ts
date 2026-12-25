import { beforeEach, describe, expect, it, mock } from "bun:test";

mock.module("server-only", () => ({}));

class RedirectError extends Error {
  constructor(readonly url: string) {
    super(`NEXT_REDIRECT ${url}`);
  }
}

type Deferred<T> = {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
};

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

let sessionDeferred = deferred<
  { kind: "signed-out" } | { kind: "signed-in" }
>();
let notesDeferred = deferred<unknown[]>();

const getCachedSession = mock(() => sessionDeferred.promise);
const cachedMyNotes = mock(() => notesDeferred.promise);

const navigation = await import("next/navigation");
mock.module("next/navigation", () => ({
  ...navigation,
  redirect: (url: string) => {
    throw new RedirectError(url);
  },
}));

const headers = await import("next/headers");
mock.module("next/headers", () => ({
  ...headers,
  cookies: async () => ({ get: () => ({ value: "7" }) }),
}));

const sessionMod = await import("@/lib/session");
mock.module("@/lib/session", () => ({
  ...sessionMod,
  getCachedSession,
}));

const serverDataMod = await import("@/lib/server-data");
mock.module("@/lib/server-data", () => ({
  ...serverDataMod,
  cachedMyNotes,
}));

const { default: NotesLayout } = await import("./layout");

beforeEach(() => {
  sessionDeferred = deferred();
  notesDeferred = deferred();
  getCachedSession.mockClear();
  cachedMyNotes.mockClear();
});

describe("NotesLayout", () => {
  it("starts getCachedSession and cachedMyNotes concurrently and redirects immediately when signed out", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);

    try {
      const renderPromise = NotesLayout({ children: "child" });

      // Both reads are started immediately, before session resolves.
      expect(getCachedSession).toHaveBeenCalledTimes(1);
      expect(cachedMyNotes).toHaveBeenCalledTimes(1);

      // Redirect happens as soon as session resolves signed-out, even while notes is still in flight.
      sessionDeferred.resolve({ kind: "signed-out" });
      await expect(renderPromise).rejects.toMatchObject({ url: "/" });

      // Rejecting the abandoned notes promise must not trigger an unhandledRejection.
      notesDeferred.reject(new Error("401 Unauthorized"));
      await Promise.resolve();
      await Promise.resolve();
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  it("awaits both session and notes when signed in", async () => {
    const renderPromise = NotesLayout({ children: "child" });

    expect(getCachedSession).toHaveBeenCalledTimes(1);
    expect(cachedMyNotes).toHaveBeenCalledTimes(1);

    sessionDeferred.resolve({ kind: "signed-in" });
    notesDeferred.resolve([]);

    const result = await renderPromise;
    expect(result).toBeDefined();
  });
});
