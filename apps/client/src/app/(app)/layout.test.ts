import { beforeEach, describe, expect, it, mock } from "bun:test";

mock.module("server-only", () => ({}));

type Deferred<T> = {
  promise: Promise<T>;
  resolve: (value: T) => void;
};

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

let sessionDeferred = deferred<
  { kind: "signed-out" } | { kind: "signed-in" }
>();
let cookiesDeferred = deferred<{
  get: (name: string) => { value: string } | undefined;
}>();

import { DEFAULT_LAB_POLICY } from "@/lib/policies/lab";
import { DEFAULT_PLAYBACK } from "@/lib/policies/playback";

const getCachedSession = mock(() => sessionDeferred.promise);
const cookies = mock(() => cookiesDeferred.promise);
const cachedPolicies = mock(async () => ({
  playback: DEFAULT_PLAYBACK,
  lab: DEFAULT_LAB_POLICY,
}));

const sessionMod = await import("@/lib/session");
mock.module("@/lib/session", () => ({
  ...sessionMod,
  getCachedSession,
  isSignedOut: (session: { kind: string }) => session.kind === "signed-out",
}));

const headersMod = await import("next/headers");
mock.module("next/headers", () => ({
  ...headersMod,
  cookies,
}));

const policiesMod = await import("@/lib/policies/server");
mock.module("@/lib/policies/server", () => ({
  ...policiesMod,
  cachedPolicies,
}));

const { default: AppLayout } = await import("./layout");

beforeEach(() => {
  sessionDeferred = deferred();
  cookiesDeferred = deferred();
  getCachedSession.mockClear();
  cookies.mockClear();
  cachedPolicies.mockClear();
});

describe("AppLayout", () => {
  it("starts getCachedSession and cookies concurrently before either resolves", async () => {
    const renderPromise = AppLayout({ children: "child" });

    expect(getCachedSession).toHaveBeenCalledTimes(1);
    expect(cookies).toHaveBeenCalledTimes(1);
    expect(cachedPolicies).not.toHaveBeenCalled();

    sessionDeferred.resolve({ kind: "signed-out" });
    cookiesDeferred.resolve({ get: () => undefined });

    await renderPromise;
    expect(cachedPolicies).not.toHaveBeenCalled();
  });

  it("loads policies and reads sidebar/project cookies when signed in", async () => {
    const getCookie = mock((name: string) => {
      if (name === "sidebar_state") return { value: "false" };
      if (name === "currentProject") return { value: "42" };
      return undefined;
    });

    const renderPromise = AppLayout({ children: "child" });
    sessionDeferred.resolve({ kind: "signed-in" });
    cookiesDeferred.resolve({ get: getCookie });

    await renderPromise;
    expect(cachedPolicies).toHaveBeenCalledTimes(1);
    expect(getCookie).toHaveBeenCalledWith("sidebar_state");
    expect(getCookie).toHaveBeenCalledWith("currentProject");
  });
});
