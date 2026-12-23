import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import type { MyProject } from "@workspace/api/api";
import type { ComponentProps } from "react";

let mockedProjects: MyProject[] = [];

mock.module("@/lib/server-data", () => ({
  cachedMyProjects: async () => mockedProjects,
}));

mock.module("@/components/dock/TopStrip", () => ({
  TopStrip: () => <div data-testid="top-strip" />,
  TopStripFallback: () => <div data-testid="top-strip-fallback" />,
}));

mock.module("@/components/home/HomeProjectList", () => ({
  HomeProjectList: ({ projects }: { projects: MyProject[] }) => (
    <div data-testid="home-project-list">{projects.length} projects</div>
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

const { default: ProjectsPage } = await import("./page");

afterEach(() => {
  cleanup();
  mockedProjects = [];
});

describe("/projects page", () => {
  it("shows onboarding copy, Create a project, and Connect dit when user has zero projects", async () => {
    mockedProjects = [];

    render(await ProjectsPage());

    expect(
      screen.getByRole("heading", { name: "Start your first project" })
    ).toBeTruthy();
    expect(
      screen.getByText(
        /Projects hold your synced Ableton Live sessions, audio versions, and collections\./
      )
    ).toBeTruthy();

    const createLink = screen.getByRole("link", { name: /Create a project/ });
    expect(createLink.getAttribute("href")).toBe("/project/new");

    const connectLink = screen.getByRole("link", { name: "Connect dit" });
    expect(connectLink.getAttribute("href")).toBe("/device");
  });

  it("renders the project list when the user already has projects", async () => {
    mockedProjects = [{ id: 1, name: "Night Swim" } as unknown as MyProject];

    render(await ProjectsPage());

    expect(screen.getByTestId("home-project-list")).toBeTruthy();
    expect(
      screen.queryByRole("heading", { name: "Start your first project" })
    ).toBeNull();
  });
});
