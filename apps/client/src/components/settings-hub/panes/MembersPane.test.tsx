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

  it("falls back to emailEnabled=false when cachedInstance fails", async () => {
    instanceResult = { error: "unavailable" };

    const element = (await MembersPane.Content({
      project,
      searchParams: {},
    })) as ReactElement<{ emailEnabled?: boolean }>;

    expect(element.props.emailEnabled).toBe(false);
  });
});
