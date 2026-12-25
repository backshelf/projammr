import { describe, expect, it, mock } from "bun:test";
import type { ReactElement } from "react";
import type { Instance, Project } from "@workspace/api/api";
import { sessionUser } from "@/lib/session-state";

const getProjectMembers = mock(async () => []);
const getProjectInvites = mock(async () => []);
mock.module("@/actions/members", () => ({
  getProjectMembers,
  getProjectInvites,
  createInvite: mock(),
  leaveProject: mock(),
  removeMember: mock(),
  revokeInvite: mock(),
  transferOwnership: mock(),
  updateMemberRole: mock(),
}));

let instanceResult: Instance | { error: string } = {
  emailEnabled: true,
} as Instance;
mock.module("@/lib/server-data", () => ({
  cachedInstance: async () => instanceResult,
}));

mock.module("@/lib/session", () => ({
  getCachedSession: async () => ({
    kind: "member" as const,
    user: { id: "u1", name: "Ada", email: "ada@example.com" },
    session: { id: "s1" },
  }),
  sessionUser,
}));

let whoMayInvite = "admin";
mock.module("@/lib/settings/server", () => ({
  cachedEffectiveSettings: async () => ({
    values: { "project-sharing.whoMayInvite": whoMayInvite },
  }),
}));

const { MembersPane } = await import("./MembersPane");

const project = { id: 7, name: "Midnight Sessions" } as Project;

describe("MembersPane", () => {
  it("passes emailEnabled from cachedInstance to SettingsMembers", async () => {
    instanceResult = { emailEnabled: true } as Instance;

    const element = (await MembersPane.Content({
      project,
      searchParams: {},
    })) as ReactElement<{ emailEnabled?: boolean }>;

    expect(element.props.emailEnabled).toBe(true);
  });

  it("reads the invites for whoever the project lets invite", async () => {
    const readsInvites = async (role: Project["role"]) => {
      getProjectInvites.mockClear();
      await MembersPane.Content({
        project: { ...project, role },
        searchParams: {},
      });
      return getProjectInvites.mock.calls.length > 0;
    };

    whoMayInvite = "admin";
    expect(await readsInvites("editor")).toBe(false);
    expect(await readsInvites("admin")).toBe(true);

    whoMayInvite = "editor";
    expect(await readsInvites("viewer")).toBe(false);
    expect(await readsInvites("editor")).toBe(true);
  });

  it("falls back to emailEnabled=false when cachedInstance fails", async () => {
    instanceResult = { error: "unavailable" };

    const element = (await MembersPane.Content({
      project,
      searchParams: {},
    })) as ReactElement<{ emailEnabled?: boolean }>;

    expect(element.props.emailEnabled).toBe(false);
  });
});
