import { beforeEach, describe, expect, it, mock } from "bun:test";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { MyProject, ProjectCounts } from "@workspace/api/api";

mock.module("server-only", () => ({}));

const cachedCollectionSummaries = mock(async () => []);
const cachedTrackSummaries = mock(async () => []);
const cachedMyNotes = mock(async () => []);
const cachedProjectCounts = mock<(projectId: number) => Promise<ProjectCounts>>(
  async () => ({
    activeTracks: 4,
    archivedTracks: 1,
    activeSessions: 6,
    unassignedSets: 3,
    missingSamples: 2,
  })
);
const cachedProjectToday = mock(async () => {
  throw new Error("AppSidebarGroup must not call cachedProjectToday");
});

mock.module("@/lib/server-data", () => ({
  cachedCollectionSummaries,
  cachedTrackSummaries,
  cachedMyNotes,
  cachedProjectCounts,
  cachedProjectToday,
}));

const capturedSections: Record<string, unknown>[] = [];
mock.module("@/components/sidebar/SidebarSections", () => ({
  SidebarSections: ({ sections }: { sections: Record<string, unknown> }) => {
    capturedSections.push(sections);
    return null;
  },
}));
mock.module("@/components/sidebar/SidebarRecents", () => ({
  SidebarCollections: () => null,
  SidebarRecentTracks: () => null,
  SidebarRecentNotes: () => null,
}));
mock.module("@/components/sidebar/SidebarNavLink", () => ({
  SidebarNavLink: ({ children }: { children?: ReactNode }) => children ?? null,
}));
mock.module("@workspace/ui/components/sidebar", () => ({
  SidebarMenu: ({ children }: { children?: ReactNode }) => children ?? null,
  SidebarMenuItem: ({ children }: { children?: ReactNode }) => children ?? null,
}));

const { AppSidebarGroup } = await import("./AppSidebarGroup");

const makeProject = (role: MyProject["role"]): MyProject =>
  ({
    id: 42,
    name: "Demo Project",
    role,
    image: null,
  }) as unknown as MyProject;

beforeEach(() => {
  cachedProjectCounts.mockClear();
  cachedProjectToday.mockClear();
  capturedSections.length = 0;
});

describe("AppSidebarGroup", () => {
  it("reads unassignedSets and missingSamples from cachedProjectCounts without calling cachedProjectToday", async () => {
    const el = await AppSidebarGroup({ project: makeProject("editor") });
    renderToStaticMarkup(el);

    expect(cachedProjectCounts).toHaveBeenCalledTimes(1);
    expect(cachedProjectCounts).toHaveBeenCalledWith(42);
    expect(cachedProjectToday).not.toHaveBeenCalled();

    const sections = capturedSections[0] as {
      studio?: { children?: ReactNode };
    };
    const studioHtml = renderToStaticMarkup(sections.studio?.children ?? null);
    expect(studioHtml).toContain("3");
    expect(studioHtml).toContain("2");
  });

  it("skips cachedProjectCounts for viewer role", async () => {
    const el = await AppSidebarGroup({ project: makeProject("viewer") });
    renderToStaticMarkup(el);

    expect(cachedProjectCounts).not.toHaveBeenCalled();
    expect(cachedProjectToday).not.toHaveBeenCalled();
  });
});
