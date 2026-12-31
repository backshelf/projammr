import { beforeEach, describe, expect, it, mock } from "bun:test";
import {
  isValidElement,
  Suspense,
  type ReactElement,
  type ReactNode,
} from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type {
  ActionError,
  ProjectCounts,
  ProjectSetup,
} from "@workspace/api/api";
import { DEFAULT_POLICIES } from "@/lib/policies/policies";
import { effectiveSettings } from "@/lib/settings/effective";

mock.module("server-only", () => ({}));
mock.module("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
  redirect: () => {
    throw new Error("NEXT_REDIRECT");
  },
  useRouter: () => ({ push: mock(), replace: mock(), refresh: mock() }),
  usePathname: () => "/project/7",
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({}),
}));

const getProjectCounts =
  mock<(projectId: number) => Promise<ProjectCounts | ActionError>>();
const getCollectionsPageForProject = mock(async () => ({
  rows: [],
  rowCount: 0,
  page: 1,
  pageSize: 50,
  facets: {},
  groups: [],
}));
const getProjectHeatmap = mock(async () => []);
const getProjectPlugins = mock(async () => []);
const getProjectSetup = mock(async (): Promise<ProjectSetup | ActionError> => ({
  hasAudio: true,
  hasSaves: true,
  hasCompany: true,
}));
const getSessionDaws = mock(async () => []);
const getTracksPageForProject = mock(async () => ({
  rows: [],
  rowCount: 99,
  page: 1,
  pageSize: 1,
}));
const getSessionsPageForProject = mock(async () => ({
  rows: [],
  rowCount: 99,
  page: 1,
  pageSize: 1,
}));

const realProjects = await import("@/actions/projects");
mock.module("@/actions/projects", () => ({
  ...realProjects,
  getProjectCounts,
  getCollectionsPageForProject,
  getProjectHeatmap,
  getProjectPlugins,
  getProjectSetup,
  getSessionDaws,
}));

const realTracks = await import("@/actions/tracks");
mock.module("@/actions/tracks", () => ({
  ...realTracks,
  getTracksPageForProject,
}));

const realSessions = await import("@/actions/sessions");
mock.module("@/actions/sessions", () => ({
  ...realSessions,
  getSessionsPageForProject,
}));

mock.module("@/actions/members", () => ({
  getProjectMembers: mock(async () => []),
}));

const getMyMachines = mock(async () => ({ machines: [] }));
mock.module("@/actions/machines", () => ({
  getMyMachines,
}));

mock.module("@/lib/policies/server", () => ({
  cachedPolicies: mock(async () => DEFAULT_POLICIES),
}));

mock.module("@/lib/settings/server", () => ({
  cachedEffectiveSettings: mock(async () => effectiveSettings({}, "v1")),
}));

mock.module("@/lib/formatters", () => ({
  cachedFormatters: mock(async () => ({
    timeZone: "UTC",
    dateTime: () => "Jan 1, 2026",
  })),
}));

const defaultProject = {
  id: 7,
  name: "Test Album",
  role: "editor" as "editor" | "viewer",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-02T00:00:00.000Z",
  description: null,
  image: null,
  artwork: null,
  links: [],
  attachments: [],
};

const cachedProject = mock(async () => ({ ...defaultProject }));

const cachedCollectionSummaries = mock(async () => [
  { id: 1, title: "Side A", trackCount: 2 },
  { id: 2, title: "Side B", trackCount: 3 },
]);

const cachedProjectToday = mock(async () => ({
  readAt: "2026-06-10T12:00:00.000Z",
  since: "2026-06-08T12:00:00.000Z",
  sinceLastVisit: true,
  renders: [],
  saves: [],
  comments: [],
  recentWork: [],
  lastSave: null,
  counts: { renders: 0, renderedTracks: 0, saves: 0, comments: 0 },
  quiet: { tracks: [], total: 0 },
  unassignedSets: { sessions: [], total: 1 },
  missingSamples: 0,
  hasSets: true,
}));

const realServerData = await import("@/lib/server-data");
mock.module("@/lib/server-data", () => ({
  ...realServerData,
  cachedCollectionSummaries,
  cachedCustomFields: mock(async () => []),
  cachedLabels: mock(async () => []),
  cachedPriorityLevels: mock(async () => []),
  cachedProject,
  cachedProjectSamples: mock(async () => []),
  cachedProjectToday,
  cachedStatuses: mock(async () => []),
}));

const pluginInventoryProps: { sessionCount?: number }[] = [];
mock.module("@/components/project/PluginInventory", () => ({
  PluginInventory: (props: { sessionCount: number }) => {
    pluginInventoryProps.push(props);
    return null;
  },
}));

const { default: ProjectPage } = await import("./page");

/** Recursively walks a React element tree (including props) to find elements by component name. */
function findElementsByName(node: unknown, name: string): ReactElement[] {
  const found: ReactElement[] = [];
  const visit = (value: unknown) => {
    if (value == null || typeof value !== "object") return;
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    if (isValidElement(value)) {
      if (typeof value.type === "function" && value.type.name === name) {
        found.push(value);
      }
      const props = value.props as Record<string, unknown>;
      for (const propValue of Object.values(props)) {
        visit(propValue);
      }
      return;
    }
    for (const entry of Object.values(value as Record<string, unknown>)) {
      visit(entry);
    }
  };
  visit(node);
  return found;
}

async function resolveAsyncElement(element: ReactElement): Promise<ReactNode> {
  const fn = element.type as (
    props: Record<string, unknown>
  ) => Promise<ReactNode>;
  return fn(element.props as Record<string, unknown>);
}

beforeEach(() => {
  cachedProject.mockImplementation(async () => ({ ...defaultProject }));
  getProjectCounts.mockReset();
  getTracksPageForProject.mockClear();
  getSessionsPageForProject.mockClear();
  getCollectionsPageForProject.mockClear();
  getProjectPlugins.mockClear();
  getMyMachines.mockClear();
  cachedCollectionSummaries.mockImplementation(async () => [
    { id: 1, title: "Side A", trackCount: 2 },
    { id: 2, title: "Side B", trackCount: 3 },
  ]);
  pluginInventoryProps.length = 0;
});

describe("ProjectPage summary counts", () => {
  it("calls getProjectCounts once instead of pageSize: 1 track/session pages and passes counts to summary sections", async () => {
    getProjectCounts.mockResolvedValue({
      activeTracks: 11,
      archivedTracks: 3,
      archivedCollections: 0,
      activeSessions: 5,
      unassignedSets: 0,
      missingSamples: 0,
      hasSets: true,
    });

    const tree = await ProjectPage({ projectId: 7 });

    expect(getProjectCounts).toHaveBeenCalledTimes(1);
    expect(getProjectCounts).toHaveBeenCalledWith(7);
    expect(getTracksPageForProject).not.toHaveBeenCalled();
    expect(getSessionsPageForProject).not.toHaveBeenCalled();

    const [bylineSection] = findElementsByName(tree, "ProjectBylineSection");
    const [homeBody] = findElementsByName(tree, "ProjectHomeBody");
    const [railCounts] = findElementsByName(tree, "ProjectRailCounts");
    const [studioRail] = findElementsByName(tree, "ProjectStudioRailBlock");

    // The title is the project's name already.
    expect(findElementsByName(tree, "Breadcrumbs")).toHaveLength(0);
    expect(bylineSection).toBeDefined();
    expect(homeBody).toBeDefined();
    expect(railCounts).toBeDefined();
    expect(studioRail).toBeDefined();

    const homeBodyEl = await resolveAsyncElement(homeBody!);
    const [pluginSection] = findElementsByName(
      homeBodyEl,
      "PluginInventorySection"
    );
    expect(pluginSection).toBeDefined();

    const bylineEl = (await resolveAsyncElement(
      bylineSection!
    )) as ReactElement;
    const [projectByline] = findElementsByName(bylineEl, "ProjectByline");
    expect(projectByline).toBeDefined();
    const bylineHtml = renderToStaticMarkup(
      await resolveAsyncElement(projectByline!)
    );
    expect(bylineHtml).toContain("2 collections · 11 tracks · 5 sets");
    expect(bylineHtml).toContain("3 archived · 14 total");

    const pluginEl = (await resolveAsyncElement(
      pluginSection!
    )) as ReactElement;
    renderToStaticMarkup(pluginEl);
    expect(pluginInventoryProps).toHaveLength(1);
    expect(pluginInventoryProps[0]?.sessionCount).toBe(5);

    const railHtml = renderToStaticMarkup(
      await resolveAsyncElement(railCounts!)
    );
    expect(railHtml).toContain("2 collections · 11 tracks");

    const studioHtml = renderToStaticMarkup(
      await resolveAsyncElement(studioRail!)
    );
    expect(studioHtml).toContain("5 sets");
    expect(studioHtml).toContain("1 unassigned");
  });

  it("falls back to 0 in all summary sections when getProjectCounts returns an ActionError", async () => {
    getProjectCounts.mockResolvedValue({
      error: "Failed to fetch project counts",
    });

    const tree = await ProjectPage({ projectId: 7 });

    expect(getProjectCounts).toHaveBeenCalledTimes(1);
    expect(getTracksPageForProject).not.toHaveBeenCalled();
    expect(getSessionsPageForProject).not.toHaveBeenCalled();

    const [bylineSection] = findElementsByName(tree, "ProjectBylineSection");
    const [homeBody] = findElementsByName(tree, "ProjectHomeBody");
    const [railCounts] = findElementsByName(tree, "ProjectRailCounts");
    const [studioRail] = findElementsByName(tree, "ProjectStudioRailBlock");

    const homeBodyEl = await resolveAsyncElement(homeBody!);
    const [pluginSection] = findElementsByName(
      homeBodyEl,
      "PluginInventorySection"
    );

    const bylineEl = (await resolveAsyncElement(
      bylineSection!
    )) as ReactElement;
    const [projectByline] = findElementsByName(bylineEl, "ProjectByline");
    const bylineHtml = renderToStaticMarkup(
      await resolveAsyncElement(projectByline!)
    );
    expect(bylineHtml).toContain("2 collections · 0 tracks · 0 sets");
    expect(bylineHtml).not.toContain("archived");

    const pluginEl = (await resolveAsyncElement(
      pluginSection!
    )) as ReactElement;
    renderToStaticMarkup(pluginEl);
    expect(pluginInventoryProps[0]?.sessionCount).toBe(0);

    const railHtml = renderToStaticMarkup(
      await resolveAsyncElement(railCounts!)
    );
    expect(railHtml).toContain("2 collections · 0 tracks");

    const studioHtml = renderToStaticMarkup(
      await resolveAsyncElement(studioRail!)
    );
    expect(studioHtml).toContain("0 sets");
  });

  it("renders ProjectStudioRailBlock with the Repositories link for read-only members", async () => {
    cachedProject.mockResolvedValue({ ...defaultProject, role: "viewer" });
    getProjectCounts.mockResolvedValue({
      activeTracks: 4,
      archivedTracks: 0,
      archivedCollections: 0,
      activeSessions: 2,
      unassignedSets: 0,
      missingSamples: 0,
      hasSets: true,
    });

    const tree = await ProjectPage({ projectId: 7 });

    const [studioRail] = findElementsByName(tree, "ProjectStudioRailBlock");
    expect(studioRail).toBeDefined();

    const studioHtml = renderToStaticMarkup(
      await resolveAsyncElement(studioRail!)
    );
    expect(studioHtml).toContain("2 sets");
    expect(studioHtml).toContain('href="/project/7/session/all"');
    expect(studioHtml).toContain('href="/project/7/plugins"');
    expect(studioHtml).toContain('href="/project/7/samples"');
    expect(studioHtml).toContain('href="/project/7/repos"');
    expect(studioHtml).toContain("Repositories");
  });

  it("keeps ProjectStudioRailBlock links working for read-only members when counts fail", async () => {
    cachedProject.mockResolvedValue({ ...defaultProject, role: "viewer" });
    getProjectCounts.mockResolvedValue({
      error: "Failed to fetch project counts",
    });

    const tree = await ProjectPage({ projectId: 7 });

    const [studioRail] = findElementsByName(tree, "ProjectStudioRailBlock");
    expect(studioRail).toBeDefined();

    const studioHtml = renderToStaticMarkup(
      await resolveAsyncElement(studioRail!)
    );
    expect(studioHtml).toContain("0 sets");
    expect(studioHtml).toContain('href="/project/7/repos"');
    expect(studioHtml).toContain("Repositories");
  });

  it("reserves TodayReadoutFallback on ProjectMastheadReadout and omits ProjectQuickstart once every step is done", async () => {
    getProjectCounts.mockResolvedValue({
      activeTracks: 4,
      archivedTracks: 0,
      archivedCollections: 0,
      activeSessions: 2,
      unassignedSets: 0,
      missingSamples: 0,
      hasSets: true,
    });

    const tree = await ProjectPage({ projectId: 7 });

    const suspenseBoundaries: ReactElement<{
      fallback?: ReactNode;
      children?: ReactNode;
    }>[] = [];
    const visitSuspense = (value: unknown) => {
      if (value == null || typeof value !== "object") return;
      if (Array.isArray(value)) {
        for (const item of value) visitSuspense(item);
        return;
      }
      if (isValidElement(value)) {
        if (value.type === Suspense) {
          suspenseBoundaries.push(
            value as ReactElement<{
              fallback?: ReactNode;
              children?: ReactNode;
            }>
          );
        }
        const props = value.props as Record<string, unknown>;
        for (const propValue of Object.values(props)) visitSuspense(propValue);
      }
    };
    visitSuspense(tree);

    const readoutBoundary = suspenseBoundaries.find(
      (boundary) =>
        findElementsByName(boundary.props.children, "ProjectMastheadReadout")
          .length > 0
    );
    expect(readoutBoundary).toBeDefined();
    expect(
      findElementsByName(
        readoutBoundary?.props.fallback,
        "TodayReadoutFallback"
      )
    ).toHaveLength(1);

    const [homeBody] = findElementsByName(tree, "ProjectHomeBody");
    const homeBodyEl = await resolveAsyncElement(homeBody!);
    expect(findElementsByName(homeBodyEl, "ProjectQuickstart")).toHaveLength(0);
    expect(getMyMachines).not.toHaveBeenCalled();
  });

  it("keeps the steps on a project with a track but no dit, and offers a track where there is none", async () => {
    getProjectSetup.mockResolvedValueOnce({
      hasAudio: true,
      hasSaves: false,
      hasCompany: true,
    });
    getProjectCounts.mockResolvedValue({
      activeTracks: 1,
      archivedTracks: 0,
      archivedCollections: 0,
      activeSessions: 0,
      unassignedSets: 0,
      missingSamples: 0,
      hasSets: false,
    });
    const bodyOf = async () => {
      const tree = await ProjectPage({ projectId: 7 });
      const [homeBody] = findElementsByName(tree, "ProjectHomeBody");
      return resolveAsyncElement(homeBody!);
    };

    const withTrack = await bodyOf();
    expect(findElementsByName(withTrack, "ProjectQuickstart")).toHaveLength(1);
    expect(findElementsByName(withTrack, "AddTrackAction")).toHaveLength(0);

    getProjectCounts.mockResolvedValue({
      activeTracks: 0,
      archivedTracks: 0,
      archivedCollections: 0,
      activeSessions: 0,
      unassignedSets: 0,
      missingSamples: 0,
      hasSets: false,
    });
    expect(findElementsByName(await bodyOf(), "AddTrackAction")).toHaveLength(
      1
    );
  });

  it("moves the steps left under what is new once the project is under way", async () => {
    getProjectCounts.mockResolvedValue({
      activeTracks: 9,
      archivedTracks: 0,
      archivedCollections: 0,
      activeSessions: 0,
      unassignedSets: 0,
      missingSamples: 0,
      hasSets: false,
    });
    const layoutWith = async (worked: number) => {
      getProjectSetup.mockResolvedValueOnce({
        hasAudio: true,
        hasSaves: false,
        hasCompany: true,
      });
      const today = await cachedProjectToday();
      cachedProjectToday.mockResolvedValueOnce({
        ...today,
        recentWork: Array.from({ length: worked }, () => ({})) as never[],
      });
      const tree = await ProjectPage({ projectId: 7 });
      const [homeBody] = findElementsByName(tree, "ProjectHomeBody");
      const body = (await resolveAsyncElement(homeBody!)) as ReactElement<{
        children: ReactNode[];
      }>;
      return body.props.children.flatMap((child) => {
        if (!isValidElement<{ order?: { id: string }[] }>(child)) return [];
        if (child.props.order) return child.props.order.map(({ id }) => id);
        const { type } = child;
        return typeof type === "function" && type.name === "ProjectQuickstart"
          ? ["steps"]
          : [];
      });
    };

    expect((await layoutWith(1)).slice(0, 5)).toEqual([
      "steps",
      "new",
      "feedback",
      "continue",
      "activity",
    ]);
    expect((await layoutWith(3)).slice(0, 5)).toEqual([
      "new",
      "feedback",
      "continue",
      "activity",
      "steps",
    ]);
  });

  it("does not count an empty home as having seen anything", async () => {
    const readAtOf = async () => {
      const tree = await ProjectPage({ projectId: 7 });
      const [homeBody] = findElementsByName(tree, "ProjectHomeBody");
      const body = await resolveAsyncElement(homeBody!);
      const [visit] = findElementsByName(body, "RecordVisit");
      return (visit!.props as { readAt: string }).readAt;
    };
    const counts = {
      activeTracks: 0,
      archivedTracks: 0,
      archivedCollections: 0,
      activeSessions: 0,
      unassignedSets: 0,
      missingSamples: 0,
      hasSets: false,
    };

    cachedCollectionSummaries.mockResolvedValue([]);
    getProjectCounts.mockResolvedValue(counts);
    expect(await readAtOf()).toBe(defaultProject.createdAt);

    getProjectCounts.mockResolvedValue({ ...counts, activeTracks: 1 });
    expect(await readAtOf()).toBe("2026-06-10T12:00:00.000Z");
  });

  it("resolves ProjectQuickstart atomically inside ProjectHomeBody without a nested Suspense on empty projects", async () => {
    getProjectSetup.mockResolvedValueOnce({
      hasAudio: false,
      hasSaves: false,
      hasCompany: false,
    });
    cachedCollectionSummaries.mockResolvedValue([]);
    getProjectCounts.mockResolvedValue({
      activeTracks: 0,
      archivedTracks: 0,
      archivedCollections: 0,
      activeSessions: 0,
      unassignedSets: 0,
      missingSamples: 0,
      hasSets: false,
    });

    const tree = await ProjectPage({ projectId: 7 });
    const [homeBody] = findElementsByName(tree, "ProjectHomeBody");
    const homeBodyEl = (await resolveAsyncElement(homeBody!)) as ReactElement<{
      children?: ReactNode[];
    }>;

    expect(getMyMachines).toHaveBeenCalledTimes(1);
    const quickstartSections = findElementsByName(
      homeBodyEl,
      "ProjectQuickstart"
    );
    expect(quickstartSections).toHaveLength(1);

    // Ensure ProjectQuickstart is a direct child of SectionFold, not wrapped in Suspense.
    const foldChildren = Array.isArray(homeBodyEl.props.children)
      ? homeBodyEl.props.children
      : [homeBodyEl.props.children];
    const quickstartDirectChild = foldChildren.find(
      (child) =>
        isValidElement(child) &&
        typeof child.type === "function" &&
        child.type.name === "ProjectQuickstart"
    );
    expect(quickstartDirectChild).toBeDefined();
  });
});
