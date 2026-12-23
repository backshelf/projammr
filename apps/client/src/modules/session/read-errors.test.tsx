import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import type { ActionError } from "@workspace/api/api";
import {
  DEFAULT_FORMAT_PREFS,
  formattersFor,
} from "@workspace/ui/lib/formatters";
import { policiesFrom } from "@/lib/policies/from-settings";
import { effectiveSettings } from "@/lib/settings/effective";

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

const sessionFixture = {
  id: 10,
  projectId: 1,
  trackId: null,
  track: null,
  name: "Synth Pass",
  main: false,
  daw: "ableton",
  dawName: "Ableton Live",
  dawCapabilities: [],
  artwork: null,
  notes: null,
  attachments: [],
  samples: [],
  repoId: null,
  repoName: null,
  openOn: [],
  archived: false,
  currentBranchName: "main",
  saveCount: 2,
  history: {
    saves: 2,
    commits: 1,
    machines: 1,
    firstSeenAt: "2026-01-01T00:00:00Z",
    timeInSet: 0,
    contentRetentionDays: 30,
  },
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-02T00:00:00Z",
  localFilepath: null,
  localFileCreatedAt: null,
  localFileUpdatedAt: null,
  latestSave: null,
};

const projectFixture = {
  id: 1,
  name: "Record",
  role: "owner",
  artwork: null,
};

let branchesRes: unknown[] | ActionError = [];
let savesRes: unknown[] | ActionError = [];
let commitsRes: unknown[] | ActionError = [];

mock.module("@/lib/server-data", () => ({
  cachedProject: async () => projectFixture,
  cachedSession: async () => sessionFixture,
  cachedCollection: async () => ({ error: "Not found", status: 404 }),
}));
mock.module("@/actions/sessions", () => ({
  getSessionBranches: async () => branchesRes,
  getSessionSaves: async () => savesRes,
  getSessionCommits: async () => commitsRes,
  getSessionDiff: async () => ({ error: "Not found", status: 404 }),
  getSessionPresence: async () => [],
}));
mock.module("@/actions/projects", () => ({
  getProjectSamples: async () => [],
}));
mock.module("@/lib/formatters", () => ({
  cachedFormatters: async () => formattersFor(DEFAULT_FORMAT_PREFS, "UTC"),
}));
mock.module("@/lib/policies/server", () => ({
  cachedPolicies: async () =>
    policiesFrom(effectiveSettings({}, "test").values),
}));

// Stub heavy child components so we assert the server component's own branching.
mock.module("@/components/art/ArtProvider", () => ({
  ArtProvider: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
}));
mock.module("@/components/masthead/Masthead", () => ({
  Masthead: ({ title }: { title: React.ReactNode }) => <header>{title}</header>,
}));
mock.module("@/components/layout/Breadcrumbs", () => ({
  Breadcrumbs: () => null,
}));
mock.module("@/components/editing/InlineTitleEditor", () => ({
  default: ({ value }: { value: string }) => <h1>{value}</h1>,
}));
mock.module("@/components/editing/InlinePropertyEditor", () => ({
  default: () => null,
}));
mock.module("@/components/editing/Description", () => ({
  default: () => null,
}));
mock.module("@/components/session/MainToggle", () => ({
  default: () => null,
}));
mock.module("@/components/session/OpenInDawButton", () => ({
  OpenInDawButton: () => null,
}));
mock.module("@/components/session/OpenInLiveFlag", () => ({
  OpenInLiveFlag: () => null,
}));
mock.module("@/components/session/SessionBranchPicker", () => ({
  SessionBranchPicker: () => <div data-testid="branch-picker" />,
}));
mock.module("@/components/session/SessionSamples", () => ({
  SessionSamples: () => null,
}));
mock.module("@/components/session/SessionSaveDiffCard", () => ({
  SessionSaveDiffCard: () => null,
}));
mock.module("@/components/session/SessionCommitLog", () => ({
  SessionCommitLog: () => <div data-testid="commit-log" />,
  SessionSaveLog: () => <div data-testid="save-log" />,
}));
mock.module("@/components/session/HistoryRuler", () => ({
  HistoryRuler: () => <div data-testid="history-ruler" />,
}));
mock.module("@/components/session/SessionBranchGraph", () => ({
  SessionBranchGraph: () => <div data-testid="branch-graph" />,
}));
mock.module("@/components/session/CompareControls", () => ({
  CompareControls: () => null,
}));
mock.module("@/components/session/LogControls", () => ({
  OlderCommits: () => null,
  ShowCheckpointsToggle: () => null,
}));
mock.module("@/components/attachments/AttachmentList", () => ({
  AttachmentList: () => null,
}));
mock.module("@/components/comments/CommentSection", () => ({
  default: () => null,
}));
mock.module("@/components/layout/RightSideBlur", () => ({
  default: ({ children }: { children: React.ReactNode }) => (
    <aside>{children}</aside>
  ),
  RailCollapseButton: () => null,
}));
mock.module("@/components/product-linking/LinkToDialog", () => ({
  LinkToDialog: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
}));
mock.module("@/components/navigation/AppLink", () => ({
  AppLink: ({
    href,
    children,
  }: {
    href: string;
    children: React.ReactNode;
  }) => <a href={href}>{children}</a>,
}));

const SessionPage = (await import("./page")).default;
const SessionHistoryPage = (await import("./history")).default;

const serverError: ActionError = { error: "Backend timeout", status: 504 };

beforeEach(() => {
  branchesRes = [];
  savesRes = [];
  commitsRes = [];
  refresh.mockClear();
});

afterEach(cleanup);

describe("Session views read error handling", () => {
  it("renders compact ReadErrorState in SessionPage when branches or history reads fail", async () => {
    branchesRes = serverError;
    savesRes = serverError;
    commitsRes = serverError;

    render(await SessionPage({ projectId: 1, sessionId: 10 }));

    const alerts = screen.getAllByRole("alert");
    expect(alerts.length).toBe(2);
    expect(
      alerts.every((el) => el.getAttribute("data-variant") === "compact")
    ).toBe(true);
    expect(screen.getByText("Couldn't load branches.")).toBeTruthy();
    expect(screen.getByText("Couldn't load session history.")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Try again" })).toHaveLength(
      2
    );
  });

  it("renders compact ReadErrorState in SessionHistoryPage when branches or history reads fail", async () => {
    branchesRes = serverError;
    savesRes = serverError;

    render(
      await SessionHistoryPage({
        projectId: 1,
        sessionId: 10,
        searchParams: {},
      })
    );

    const alerts = screen.getAllByRole("alert");
    expect(alerts.length).toBe(2);
    expect(screen.getByText("Couldn't load session branches.")).toBeTruthy();
    expect(screen.getByText("Couldn't load session history.")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Try again" })).toHaveLength(
      2
    );
  });

  it("redirects to /auth/recover on 401 from branch read", async () => {
    branchesRes = { error: "You are not signed in", status: 401 };

    let redirected: string | null = null;
    try {
      await SessionPage({ projectId: 1, sessionId: 10 });
    } catch (error) {
      if (error instanceof RedirectError) redirected = error.url;
      else throw error;
    }

    expect(redirected).toBe("/auth/recover");
  });
});
