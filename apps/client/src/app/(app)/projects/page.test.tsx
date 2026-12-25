import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import type {
  ActionError,
  MyProject,
  ReceivedInvite,
} from "@workspace/api/api";
import type { ComponentProps } from "react";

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
mock.module("@/components/dock/TopStrip", () => ({
  TopStrip: () => <div data-testid="top-strip" />,
  TopStripFallback: () => <div data-testid="top-strip-fallback" />,
}));
mock.module("@/components/home/HomeProjectList", () => ({
  HomeProjectList: ({ projects }: { projects: MyProject[] }) => (
    <div data-testid="project-list">
      {projects.map((p) => p.name).join(",")}
    </div>
  ),
}));
mock.module("@/components/navigation/AppLink", () => ({
  AppLink: ({
    href,
    children,
    ...props
  }: ComponentProps<"a"> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

let invites: ReceivedInvite[] = [];
let joinedBefore = false;
mock.module("@/actions/received-invites", () => ({
  getReceivedInvites: async () => invites,
  getMembershipHistory: async () => ({ joinedBefore }),
  acceptReceivedInvite: mock(),
  declineReceivedInvite: mock(),
}));

let projectsResult: MyProject[] | ActionError = [];
const serverData = await import("@/lib/server-data");
mock.module("@/lib/server-data", () => ({
  ...serverData,
  cachedMyProjects: async () => projectsResult,
}));

const ProjectsPage = (await import("./page")).default;

beforeEach(() => {
  projectsResult = [];
  invites = [];
  joinedBefore = false;
  refresh.mockClear();
});

afterEach(cleanup);

describe("/projects page", () => {
  it("renders ReadErrorState with retry instead of onboarding empty state on ActionError", async () => {
    projectsResult = { error: "Internal server error", status: 500 };

    render(await ProjectsPage());

    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("LOAD FAILED");
    expect(alert.textContent).toContain(
      "Couldn't load your projects from the server."
    );
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(
      screen.queryByRole("heading", { name: "Start your first project" })
    ).toBeNull();
  });

  it("redirects to /auth/recover when cachedMyProjects returns 401", async () => {
    projectsResult = { error: "You are not signed in", status: 401 };

    let redirected: string | null = null;
    try {
      await ProjectsPage();
    } catch (error) {
      if (error instanceof RedirectError) redirected = error.url;
      else throw error;
    }

    expect(redirected).toBe("/auth/recover");
  });

  it("shows onboarding copy, New project, and Connect dit when user has zero projects", async () => {
    projectsResult = [];

    render(await ProjectsPage());

    expect(
      screen.getByRole("heading", { name: "Start your first project" })
    ).toBeTruthy();
    expect(
      screen.getByText(
        "A project is one artist or band. Your songs, EPs and Ableton sets live inside it."
      )
    ).toBeTruthy();

    const createLink = screen.getByRole("link", { name: /New project/ });
    expect(createLink.getAttribute("href")).toBe("/project/new");

    const connectLink = screen.getByRole("link", { name: "Connect dit" });
    expect(connectLink.getAttribute("href")).toBe("/device");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("does not call it a first project for someone who was in one", async () => {
    joinedBefore = true;
    render(await ProjectsPage());

    expect(
      screen.getByRole("heading", { name: "You're not in a project right now" })
    ).toBeTruthy();
    expect(screen.getByText(/ask its owner to invite you again/)).toBeTruthy();
    expect(screen.getByRole("link", { name: /New project/ })).toBeTruthy();
  });

  it("puts a waiting invite first for someone in no project", async () => {
    invites = [
      {
        id: 4,
        projectName: "People Band",
        role: "viewer",
        invitedByName: "Olive",
        expiresAt: "9999-01-01T00:00:00.000Z",
      },
    ];
    render(await ProjectsPage());

    expect(
      screen.getByRole("heading", { name: "You're invited" })
    ).toBeTruthy();
    expect(screen.getByText(/viewer · invited by Olive/)).toBeTruthy();
    for (const answer of ["Accept", "Decline"]) {
      expect(
        screen.getByRole("button", {
          name: `${answer} the invite to People Band`,
        })
      ).toBeTruthy();
    }
  });

  it("applies dock and safe-area bottom clearance so the empty state clears the phone dock", async () => {
    projectsResult = [];

    const { container } = render(await ProjectsPage());
    const emptyShell = container.querySelector(".bg-paper-sunk");
    const emptyShellClassName = emptyShell?.getAttribute("class") ?? "";

    expect(emptyShellClassName).toContain("var(--dock,0px)");
    expect(emptyShellClassName).toContain("env(safe-area-inset-bottom)");
    expect(emptyShellClassName).toContain("var(--keyboard,0px)");
  });

  it("renders HomeProjectList when projects load normally", async () => {
    projectsResult = [
      {
        id: 1,
        name: "Studio Tape",
        description: null,
        links: null,
        image: null,
        archivedAt: null,
        unreadComments: 0,
        role: "owner",
        trackCount: 3,
        archivedTrackCount: 0,
        createdAt: "2026-01-01T00:00:00Z",
        updatedAt: "2026-01-01T00:00:00Z",
        lastActivityAt: null,
      },
    ];

    render(await ProjectsPage());

    expect(screen.getByTestId("project-list").textContent).toContain(
      "Studio Tape"
    );
    expect(
      screen.queryByRole("heading", { name: "Start your first project" })
    ).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
