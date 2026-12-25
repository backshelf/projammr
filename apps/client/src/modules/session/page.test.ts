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

const fakeSession = (overrides: Record<string, unknown> = {}) => ({
  id: 10,
  projectId: 7,
  trackId: null,
  track: null,
  name: "Verse Sketch",
  main: false,
  archived: false,
  artwork: null,
  daw: "ableton",
  dawName: "Ableton Live",
  dawCapabilities: [],
  currentBranchName: "main",
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-02T00:00:00Z",
  localFilepath: null,
  localFileCreatedAt: null,
  localFileUpdatedAt: null,
  notes: null,
  attachments: [],
  samples: [],
  openOn: [],
  repoId: null,
  repoName: null,
  saveCount: 0,
  history: { commits: 0, timeInSet: 0, contentRetentionDays: 30 },
  ...overrides,
});

const fakeProject = {
  id: 7,
  name: "Night Drive",
  role: "editor",
  artwork: null,
};

const fakeCollection = {
  id: 3,
  projectId: 7,
  name: "LP1",
};

const fakeFormat = {
  key: () => null,
  tempo: (v: number) => `${v} BPM`,
  relative: () => "just now",
  dateTime: () => "Jan 1, 2026",
  number: (v: number) => String(v),
  timeInSet: () => "1h",
};

const fakePolicies = {
  shell: {
    entityPageSections: { session: [] },
    inventoryDefaults: { samples: {} },
  },
};

let sessionDeferred = deferred<Record<string, unknown>>();
let projectDeferred = deferred<typeof fakeProject>();
let collectionDeferred = deferred<typeof fakeCollection>();
let branchesDeferred = deferred<unknown[]>();
let savesDeferred = deferred<unknown[]>();
let presenceDeferred = deferred<unknown[]>();
let formatDeferred = deferred<typeof fakeFormat>();
let policiesDeferred = deferred<typeof fakePolicies>();

const cachedSession = mock(() => sessionDeferred.promise);
const cachedProject = mock(() => projectDeferred.promise);
const cachedCollection = mock(() => collectionDeferred.promise);
const getSessionBranches = mock(() => branchesDeferred.promise);
const getSessionSaves = mock(() => savesDeferred.promise);
const getSessionCommits = mock(async () => []);
const getSessionPresence = mock(() => presenceDeferred.promise);
const getProjectSamples = mock(async () => []);
const cachedFormatters = mock(() => formatDeferred.promise);
const cachedPolicies = mock(() => policiesDeferred.promise);

const navigation = await import("next/navigation");
mock.module("next/navigation", () => ({
  ...navigation,
  redirect: (url: string) => {
    throw new RedirectError(url);
  },
}));

const serverDataMod = await import("@/lib/server-data");
mock.module("@/lib/server-data", () => ({
  ...serverDataMod,
  cachedSession,
  cachedProject,
  cachedCollection,
}));

const sessionsMod = await import("@/actions/sessions");
mock.module("@/actions/sessions", () => ({
  ...sessionsMod,
  getSessionBranches,
  getSessionSaves,
  getSessionCommits,
  getSessionPresence,
}));

const projectsMod = await import("@/actions/projects");
mock.module("@/actions/projects", () => ({
  ...projectsMod,
  getProjectSamples,
}));

const formattersMod = await import("@/lib/formatters");
mock.module("@/lib/formatters", () => ({
  ...formattersMod,
  cachedFormatters,
}));

const policiesMod = await import("@/lib/policies/server");
mock.module("@/lib/policies/server", () => ({
  ...policiesMod,
  cachedPolicies,
}));

const { default: SessionPage } = await import("./page");

function resetMocks() {
  sessionDeferred = deferred();
  projectDeferred = deferred();
  collectionDeferred = deferred();
  branchesDeferred = deferred();
  savesDeferred = deferred();
  presenceDeferred = deferred();
  formatDeferred = deferred();
  policiesDeferred = deferred();

  cachedSession.mockClear();
  cachedProject.mockClear();
  cachedCollection.mockClear();
  getSessionBranches.mockClear();
  getSessionSaves.mockClear();
  getSessionCommits.mockClear();
  getSessionPresence.mockClear();
  getProjectSamples.mockClear();
  cachedFormatters.mockClear();
  cachedPolicies.mockClear();
}

function resolveSecondary() {
  projectDeferred.resolve(fakeProject);
  collectionDeferred.resolve(fakeCollection);
  branchesDeferred.resolve([]);
  savesDeferred.resolve([]);
  presenceDeferred.resolve([]);
  formatDeferred.resolve(fakeFormat);
  policiesDeferred.resolve(fakePolicies);
}

beforeEach(resetMocks);

describe("SessionPage", () => {
  it("initiates all 7 parameter-driven fetches concurrently with cachedSession without calling getProjectSamples", async () => {
    const pagePromise = SessionPage({
      projectId: 7,
      collectionId: 3,
      sessionId: 10,
      searchParams: {},
    });

    // All 7 parameter-driven fetches start before cachedSession resolves.
    expect(cachedSession).toHaveBeenCalledWith(10);
    expect(cachedProject).toHaveBeenCalledWith(7);
    expect(cachedCollection).toHaveBeenCalledWith(3);
    expect(getSessionBranches).toHaveBeenCalledWith(10);
    expect(getSessionSaves).toHaveBeenCalledWith(10, 100, {
      includeMeta: true,
    });
    expect(getSessionPresence).toHaveBeenCalledWith(10);
    expect(getProjectSamples).not.toHaveBeenCalled();
    expect(cachedFormatters).toHaveBeenCalledWith(7);
    expect(cachedPolicies).toHaveBeenCalledWith(7);
    // Without ?branch=, commits waits for session.currentBranchName.
    expect(getSessionCommits).not.toHaveBeenCalled();

    sessionDeferred.resolve(
      fakeSession({
        currentBranchName: "mix-v2",
        collections: [{ id: 3 }],
      })
    );
    resolveSecondary();

    await pagePromise;
    expect(getProjectSamples).not.toHaveBeenCalled();
    expect(getSessionCommits).toHaveBeenCalledTimes(1);
    expect(getSessionCommits).toHaveBeenCalledWith(10, {
      branch: "mix-v2",
      limit: 30,
      includeMeta: false,
    });
  });

  it("starts getSessionCommits concurrently when searchParams.branch is provided", async () => {
    const pagePromise = SessionPage({
      projectId: 7,
      sessionId: 10,
      searchParams: { branch: "alt-arrangement" },
    });

    expect(getSessionCommits).toHaveBeenCalledTimes(1);
    expect(getSessionCommits).toHaveBeenCalledWith(10, {
      branch: "alt-arrangement",
      limit: 30,
      includeMeta: true,
    });

    sessionDeferred.resolve(fakeSession({ currentBranchName: "main" }));
    resolveSecondary();

    await pagePromise;
    // Reuses the eagerly started promise rather than fetching commits twice.
    expect(getSessionCommits).toHaveBeenCalledTimes(1);
  });

  it("redirects linked sessions without unhandled rejections if eager fetches reject", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);

    try {
      const pagePromise = SessionPage({
        projectId: 7,
        collectionId: 3,
        sessionId: 10,
        searchParams: { branch: "chorus", setComment: "77" },
      });

      sessionDeferred.resolve(
        fakeSession({
          trackId: 99,
          track: { id: 99, title: "Track", collections: [{ id: 3 }] },
        })
      );

      await expect(pagePromise).rejects.toMatchObject({
        url: "/project/7/collection/3/track/99?studio=overview&session=10&return=1&branch=chorus&setComment=77",
      });
      expect(getProjectSamples).not.toHaveBeenCalled();

      projectDeferred.reject(new Error("aborted"));
      collectionDeferred.reject(new Error("aborted"));
      branchesDeferred.reject(new Error("aborted"));
      savesDeferred.reject(new Error("aborted"));
      presenceDeferred.reject(new Error("aborted"));
      formatDeferred.reject(new Error("aborted"));
      policiesDeferred.reject(new Error("aborted"));

      await Promise.resolve();
      await Promise.resolve();
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });
});
