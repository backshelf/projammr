import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import type {
  ActionError,
  CustomField,
  Label,
  PriorityScaleLevel,
  ProjectInvite,
  ProjectMember,
  ProjectStorage,
  RelationTypeEntry,
  Repo,
  Status,
} from "@workspace/api/api";
import {
  DEFAULT_FORMAT_PREFS,
  formattersFor,
} from "@workspace/ui/lib/formatters";
import type { HubProject } from "./types";

class RedirectError extends Error {
  constructor(readonly url: string) {
    super(`NEXT_REDIRECT ${url}`);
  }
}

const refresh = mock(() => {});
const navigation = await import("next/navigation");
mock.module("next/navigation", () => ({
  ...navigation,
  redirect: (url: string) => {
    throw new RedirectError(url);
  },
  useRouter: () => ({ refresh }),
}));

mock.module("server-only", () => ({}));

let statusesRes: Status[] | ActionError = [];
let labelsRes: Label[] | ActionError = [];
let prioritiesRes: PriorityScaleLevel[] | ActionError = [];
let relationTypesRes: RelationTypeEntry[] | ActionError = [];
let trackFieldsRes: CustomField[] | ActionError = [];
let collectionFieldsRes: CustomField[] | ActionError = [];
let membersRes: ProjectMember[] | ActionError = [];
let invitesRes: ProjectInvite[] | ActionError = [];
let assetsRes: { rows: unknown[]; rowCount: number } | ActionError = {
  rows: [],
  rowCount: 0,
};
let storageRes: ProjectStorage | ActionError = {
  scopeKind: "project",
  scopeId: "42",
  usedBytes: 0,
  limitBytes: null,
  repositoryBytes: 0,
};
let reposRes: Repo[] | ActionError = [];

mock.module("@/actions/statuses", () => ({
  getStatuses: async () => statusesRes,
}));
mock.module("@/actions/labels", () => ({
  getLabels: async () => labelsRes,
}));
mock.module("@/actions/priorities", () => ({
  getPriorityLevels: async () => prioritiesRes,
}));
mock.module("@/actions/relation-types", () => ({
  getRelationTypes: async () => relationTypesRes,
}));
mock.module("@/actions/custom-fields", () => ({
  getCustomFields: async (_projectId: number, kind?: string) =>
    kind === "collection" ? collectionFieldsRes : trackFieldsRes,
  createCustomField: mock(async () => ({})),
  updateCustomField: mock(async () => ({})),
  reorderCustomFields: mock(async () => ({})),
  deleteCustomField: mock(async () => ({ ok: true })),
}));
mock.module("@/actions/members", () => ({
  getProjectMembers: async () => membersRes,
  getProjectInvites: async () => invitesRes,
  createInvite: mock(async () => ({})),
  removeMember: mock(async () => ({})),
  revokeInvite: mock(async () => ({})),
  transferOwnership: mock(async () => ({})),
  updateMemberRole: mock(async () => ({})),
  leaveProject: mock(async () => ({ error: "no-op" })),
}));
mock.module("@/actions/assets", () => ({
  getAssetsForProject: async () => assetsRes,
}));
mock.module("@/actions/storage", () => ({
  getProjectStorage: async () => storageRes,
}));

const sessionState = await import("@/lib/session-state");
mock.module("@/lib/session", () => ({
  ...sessionState,
  getCachedSession: async () => ({
    kind: "member",
    user: { id: "u1", name: "Ada", isAnonymous: false },
    session: { id: "s1" },
  }),
}));

mock.module("@/lib/formatters", () => ({
  cachedFormatters: async () => formattersFor(DEFAULT_FORMAT_PREFS, "UTC"),
}));

mock.module("@/lib/server-data", () => ({
  cachedInstance: async () => ({ emailEnabled: false }),
  cachedProjectRepos: async () => reposRes,
}));

mock.module("@/components/settings/ProjectRepos", () => ({
  ProjectRepos: ({ repos }: { repos: Repo[] | ActionError }) =>
    Array.isArray(repos) && repos.length > 0 ? (
      <div data-testid="project-repos">repos:{repos.length}</div>
    ) : null,
}));
mock.module("@/components/settings/DuplicateAudioAudit", () => ({
  DuplicateAudioAudit: () => <div data-testid="duplicate-audio-audit" />,
}));
mock.module("@/components/uploads/FileUploader", () => ({
  FileUploader: () => <div data-testid="file-uploader" />,
}));
mock.module("@/components/tables/AssetsTable", () => ({
  AssetsTable: ({ rowCount }: { rowCount: number }) => (
    <div data-testid="assets-table">assets:{rowCount}</div>
  ),
}));
mock.module("@/components/settings/SettingsStatuses", () => ({
  SettingsStatuses: ({ statuses }: { statuses: Status[] }) => (
    <div data-testid="settings-statuses">statuses:{statuses.length}</div>
  ),
}));
mock.module("@/components/settings/SettingsLabels", () => ({
  SettingsLabels: ({ labels }: { labels: Label[] }) => (
    <div data-testid="settings-labels">labels:{labels.length}</div>
  ),
}));
mock.module("@/components/settings/SettingsPriorities", () => ({
  SettingsPriorities: ({ levels }: { levels: PriorityScaleLevel[] }) => (
    <div data-testid="settings-priorities">levels:{levels.length}</div>
  ),
}));
mock.module("@/components/settings/SettingsRelationTypes", () => ({
  SettingsRelationTypes: ({
    relationTypes,
  }: {
    relationTypes: RelationTypeEntry[];
  }) => (
    <div data-testid="settings-relation-types">
      relations:{relationTypes.length}
    </div>
  ),
}));
mock.module("@/hooks/use-project-role", () => ({
  useProjectRole: () => ({
    role: "owner",
    can: () => true,
  }),
}));
mock.module("@/components/copy-text/CopyTextProvider", () => ({
  useCopyText: () => mock(async () => {}),
}));
mock.module("@/lib/settings/provider", () => ({
  useSetting: (key: string) => {
    if (key === "project-sharing.whoMayInvite") return "admin";
    if (key === "project-sharing.inviteRole") return "editor";
    if (key === "project-sharing.inviteDays") return 7;
    return undefined;
  },
}));
mock.module("@/hooks/use-delete-gate", () => ({
  useDeleteGate: () => ({
    pending: null,
    request: mock(() => {}),
    dialog: { open: false, onOpenChange: () => {}, onConfirm: () => {} },
  }),
}));
mock.module("@workspace/ui/components/format-provider", () => ({
  useFormat: () => formattersFor(DEFAULT_FORMAT_PREFS, "UTC"),
}));

const { StatusesPane } = await import("./StatusesPane");
const { LabelsPane } = await import("./LabelsPane");
const { PrioritiesPane } = await import("./PrioritiesPane");
const { RelationTypesPane } = await import("./RelationTypesPane");
const { FieldsPane } = await import("./FieldsPane");
const { MembersPane } = await import("./MembersPane");
const { AssetsPane } = await import("./AssetsPane");

const project: HubProject = { id: 42, name: "Tape", role: "owner" };
const serverError: ActionError = {
  error: "Internal server error",
  status: 500,
};

beforeEach(() => {
  statusesRes = [];
  labelsRes = [];
  prioritiesRes = [];
  relationTypesRes = [];
  trackFieldsRes = [];
  collectionFieldsRes = [];
  membersRes = [];
  invitesRes = [];
  assetsRes = { rows: [], rowCount: 0 };
  storageRes = {
    scopeKind: "project",
    scopeId: "42",
    usedBytes: 1024,
    limitBytes: null,
    repositoryBytes: 0,
  };
  reposRes = [];
  refresh.mockClear();
});

afterEach(cleanup);

describe("Project Settings panes read error handling", () => {
  it("renders ReadErrorState on ActionError across single-read panes and preserves valid empty arrays", async () => {
    statusesRes = serverError;
    render(await StatusesPane.Content({ project, searchParams: {} }));
    expect(screen.getByRole("alert").textContent).toContain(
      "Couldn't load project statuses from the server."
    );
    expect(screen.queryByTestId("settings-statuses")).toBeNull();
    cleanup();

    statusesRes = [];
    render(await StatusesPane.Content({ project, searchParams: {} }));
    expect(screen.getByTestId("settings-statuses").textContent).toBe(
      "statuses:0"
    );
    expect(screen.queryByRole("alert")).toBeNull();
    cleanup();

    labelsRes = serverError;
    render(await LabelsPane.Content({ project, searchParams: {} }));
    expect(screen.getByRole("alert").textContent).toContain(
      "Couldn't load project labels from the server."
    );
    cleanup();

    prioritiesRes = serverError;
    render(await PrioritiesPane.Content({ project, searchParams: {} }));
    expect(screen.getByRole("alert").textContent).toContain(
      "Couldn't load priority levels from the server."
    );
    cleanup();

    relationTypesRes = serverError;
    render(await RelationTypesPane.Content({ project, searchParams: {} }));
    expect(screen.getByRole("alert").textContent).toContain(
      "Couldn't load relation types from the server."
    );
  });

  it("handles partial failures in FieldsPane without hiding the sibling kind that loaded cleanly", async () => {
    trackFieldsRes = serverError;
    collectionFieldsRes = [];

    render(await FieldsPane.Content({ project, searchParams: {} }));

    const alerts = screen.getAllByRole("alert");
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.textContent).toContain(
      "Couldn't load track custom fields from the server."
    );
    expect(screen.getByText("COLLECTIONS")).toBeTruthy();
    expect(screen.getByText(/No fields yet/)).toBeTruthy();
  });

  it("handles partial failures in MembersPane without hiding loaded sibling sections", async () => {
    membersRes = [
      {
        id: 1,
        projectId: 42,
        userId: "u1",
        role: "owner",
        createdAt: "2026-01-01T00:00:00Z",
        updatedAt: "2026-01-01T00:00:00Z",
        user: {
          id: "u1",
          name: "Ada",
          image: null,
          emailVerified: true,
          isAnonymous: false,
          createdAt: "2026-01-01T00:00:00Z",
          updatedAt: "2026-01-01T00:00:00Z",
        },
      },
    ];
    invitesRes = serverError;

    render(await MembersPane.Content({ project, searchParams: {} }));

    expect(screen.getByText("Ada")).toBeTruthy();
    const alerts = screen.getAllByRole("alert");
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.textContent).toContain(
      "Couldn't load pending invites from the server."
    );
    expect(screen.queryByText("No pending invites.")).toBeNull();
  });

  it("handles partial failures in AssetsPane without hiding loaded storage or sibling tools", async () => {
    assetsRes = serverError;
    storageRes = {
      scopeKind: "project",
      scopeId: "42",
      usedBytes: 2048,
      limitBytes: null,
      repositoryBytes: 0,
    };

    render(await AssetsPane.Content({ project, searchParams: {} }));

    expect(screen.getByText("STORAGE")).toBeTruthy();
    expect(screen.getByTestId("file-uploader")).toBeTruthy();
    expect(screen.queryByTestId("project-repos")).toBeNull();
    expect(screen.queryByTestId("assets-table")).toBeNull();
    expect(screen.getByRole("alert").textContent).toContain(
      "Couldn't load project assets from the server."
    );
  });

  it("renders ProjectRepos atomically with AssetsPane when repositories exist and omits it on error", async () => {
    reposRes = [
      {
        id: 1,
        name: "album-repo",
        lastPushAt: "2026-06-01T00:00:00.000Z",
        storage: { setBytes: 512, sampleBytes: 512, sharedBytes: 0 },
      } as Repo,
    ];

    render(await AssetsPane.Content({ project, searchParams: {} }));
    expect(screen.getByTestId("project-repos").textContent).toBe("repos:1");
    expect(screen.getByTestId("file-uploader")).toBeTruthy();
    expect(screen.getByTestId("assets-table")).toBeTruthy();
    cleanup();

    reposRes = serverError;
    render(await AssetsPane.Content({ project, searchParams: {} }));
    expect(screen.queryByTestId("project-repos")).toBeNull();
    expect(screen.getByTestId("file-uploader")).toBeTruthy();
    expect(screen.getByTestId("assets-table")).toBeTruthy();
  });

  it("redirects to /auth/recover on 401 ActionError", async () => {
    statusesRes = { error: "You are not signed in", status: 401 };

    let redirected: string | null = null;
    try {
      await StatusesPane.Content({ project, searchParams: {} });
    } catch (error) {
      if (error instanceof RedirectError) redirected = error.url;
      else throw error;
    }

    expect(redirected).toBe("/auth/recover");
  });
});
