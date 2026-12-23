import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import type { ActionError, MyProject } from "@workspace/api/api";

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
  }: {
    href: string;
    children: React.ReactNode;
  }) => <a href={href}>{children}</a>,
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
  refresh.mockClear();
});

afterEach(cleanup);

describe("/projects page", () => {
  it("renders ReadErrorState with retry instead of 'No project open' on ActionError", async () => {
    projectsResult = { error: "Internal server error", status: 500 };

    render(await ProjectsPage());

    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("LOAD FAILED");
    expect(alert.textContent).toContain(
      "Couldn't load your projects from the server."
    );
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.queryByText("No project open")).toBeNull();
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

  it("preserves the 'No project open' empty state when the server returns []", async () => {
    projectsResult = [];

    render(await ProjectsPage());

    expect(screen.getByText("No project open")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("renders HomeProjectList when projects load normally", async () => {
    projectsResult = [
      {
        id: 1,
        name: "Studio Tape",
        description: null,
        links: null,
        image: null,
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
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
