import { beforeEach, describe, expect, it, mock } from "bun:test";
import type { ActionError, Project, SettingsHubRead } from "@workspace/api/api";
import { effectiveSettings } from "@/lib/settings/effective";

class RedirectError extends Error {
  constructor(readonly url: string) {
    super(`NEXT_REDIRECT ${url}`);
  }
}

class NotFoundError extends Error {}

mock.module("server-only", () => ({}));

const navigation = await import("next/navigation");
mock.module("next/navigation", () => ({
  ...navigation,
  redirect: (url: string) => {
    throw new RedirectError(url);
  },
  notFound: () => {
    throw new NotFoundError("NOT_FOUND");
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

const cachedIsInstanceAdmin = mock();
const cachedProject = mock();
const currentProjectIdCookie = mock();
const serverData = await import("@/lib/server-data");
mock.module("@/lib/server-data", () => ({
  ...serverData,
  cachedIsInstanceAdmin,
  cachedProject,
  currentProjectIdCookie,
}));

const cachedSettingsHub = mock();
const cachedEffectiveSettings = mock();
const settingsServer = await import("@/lib/settings/server");
mock.module("@/lib/settings/server", () => ({
  ...settingsServer,
  cachedSettingsHub,
  cachedEffectiveSettings,
}));

const { hubMetadata, HubPage } = await import("./HubPage");

const memberSession = {
  kind: "member" as const,
  user: { id: "u1", name: "Ada", isAnonymous: false },
  session: { id: "s1" },
};

const sampleProject = {
  id: 7,
  name: "Night Drive",
  role: "owner",
} as Project;

const sampleHub = {
  "appearance.theme": {
    effective: "system",
    source: "default",
    writable: { user: true },
    lockable: {},
    values: {},
    updatedAt: {},
  },
} as unknown as SettingsHubRead;

const sampleEffective = effectiveSettings({}, "test");

beforeEach(() => {
  getCachedSession.mockReset();
  cachedIsInstanceAdmin.mockReset();
  cachedProject.mockReset();
  currentProjectIdCookie.mockReset();
  cachedSettingsHub.mockReset();
  cachedEffectiveSettings.mockReset();
});

describe("HubPage", () => {
  it("starts session, admin, project, hub, and effective settings reads in one parallel batch for /settings/project/:id", async () => {
    const sessionD = deferred<typeof memberSession>();
    const adminD = deferred<boolean>();
    const projectD = deferred<Project>();
    const hubD = deferred<SettingsHubRead>();
    const effectiveD = deferred<typeof sampleEffective>();

    getCachedSession.mockReturnValue(sessionD.promise);
    cachedIsInstanceAdmin.mockReturnValue(adminD.promise);
    cachedProject.mockReturnValue(projectD.promise);
    cachedSettingsHub.mockReturnValue(hubD.promise);
    cachedEffectiveSettings.mockReturnValue(effectiveD.promise);

    const renderPromise = HubPage({
      section: "project",
      projectId: 7,
      searchParams: {},
    });

    // All five reads start before any of them resolves.
    expect(currentProjectIdCookie).not.toHaveBeenCalled();
    expect(getCachedSession).toHaveBeenCalledTimes(1);
    expect(cachedIsInstanceAdmin).toHaveBeenCalledTimes(1);
    expect(cachedProject).toHaveBeenCalledWith(7);
    expect(cachedSettingsHub).toHaveBeenCalledWith(7);
    expect(cachedEffectiveSettings).toHaveBeenCalledWith(7);

    sessionD.resolve(memberSession);
    adminD.resolve(false);
    projectD.resolve(sampleProject);
    hubD.resolve(sampleHub);
    effectiveD.resolve(sampleEffective);

    await expect(renderPromise).resolves.toBeTruthy();
    expect(cachedSettingsHub).toHaveBeenCalledTimes(1);
  });

  it("loads a cookie-selected project in one parallel batch without falling back when readable", async () => {
    currentProjectIdCookie.mockResolvedValue(7);
    getCachedSession.mockResolvedValue(memberSession);
    cachedIsInstanceAdmin.mockResolvedValue(false);
    cachedProject.mockResolvedValue(sampleProject);
    cachedSettingsHub.mockResolvedValue(sampleHub);

    await expect(
      HubPage({ section: "personal", searchParams: {} })
    ).resolves.toBeTruthy();

    expect(cachedProject).toHaveBeenCalledWith(7);
    expect(cachedSettingsHub).toHaveBeenCalledTimes(1);
    expect(cachedSettingsHub).toHaveBeenCalledWith(7);
    expect(cachedEffectiveSettings).not.toHaveBeenCalled();
  });

  it("falls back to cachedSettingsHub(undefined) only when a non-URL cookie project fails to load", async () => {
    const notFoundErr: ActionError = { error: "Not found", status: 404 };
    currentProjectIdCookie.mockResolvedValue(99);
    getCachedSession.mockResolvedValue(memberSession);
    cachedIsInstanceAdmin.mockResolvedValue(false);
    cachedProject.mockResolvedValue(notFoundErr);
    cachedSettingsHub
      .mockResolvedValueOnce(notFoundErr)
      .mockResolvedValueOnce(sampleHub);

    await expect(
      HubPage({ section: "personal", searchParams: {} })
    ).resolves.toBeTruthy();

    expect(cachedSettingsHub).toHaveBeenCalledTimes(2);
    expect(cachedSettingsHub.mock.calls[0]).toEqual([99]);
    expect(cachedSettingsHub.mock.calls[1]).toEqual([undefined]);
  });

  it("redirects unauthenticated callers to /", async () => {
    currentProjectIdCookie.mockResolvedValue(0);
    getCachedSession.mockResolvedValue({ kind: "signed-out" });
    cachedIsInstanceAdmin.mockResolvedValue(false);
    cachedSettingsHub.mockResolvedValue({ error: "Unauthorized", status: 401 });

    await expect(
      HubPage({ section: "personal", searchParams: {} })
    ).rejects.toEqual(new RedirectError("/"));
  });
});

describe("hubMetadata", () => {
  const titleOf = async (place: Parameters<typeof hubMetadata>[0]) =>
    (await hubMetadata(place)).title;

  beforeEach(() => {
    currentProjectIdCookie.mockResolvedValue(undefined);
    getCachedSession.mockResolvedValue(memberSession);
    cachedIsInstanceAdmin.mockResolvedValue(false);
    cachedProject.mockResolvedValue(sampleProject);
    cachedSettingsHub.mockResolvedValue(sampleHub);
    cachedEffectiveSettings.mockResolvedValue(sampleEffective);
  });

  it("names the page and whose settings they are", async () => {
    expect(await titleOf({ section: "personal", entry: "appearance" })).toBe(
      "Appearance · Personal"
    );
    expect(
      await titleOf({ section: "project", projectId: 7, entry: "danger" })
    ).toBe("Danger zone · Night Drive");
  });

  it("says the name once where a section is a single page", async () => {
    expect(await titleOf({ section: "devices" })).toBe("Machines");
  });

  it("is a 404 for a page the section does not have", async () => {
    await expect(
      hubMetadata({ section: "personal", entry: "nowhere" })
    ).rejects.toBeInstanceOf(NotFoundError);
  });
});
