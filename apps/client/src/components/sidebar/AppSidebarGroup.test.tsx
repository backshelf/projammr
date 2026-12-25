import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import type {
  ActionError,
  CollectionSummary,
  MyProject,
  NoteSummary,
  ProjectCounts,
  TrackSummary,
} from "@workspace/api/api";
import { MotionProvider } from "@workspace/ui/components/motion-provider";
import { SidebarProvider } from "@workspace/ui/components/sidebar";
import { TooltipProvider } from "@workspace/ui/components/tooltip";
import type { ComponentProps, ReactNode } from "react";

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
  usePathname: () => "/project/1",
  useRouter: () => ({
    refresh,
    replace: mock(() => {}),
    push: mock(() => {}),
  }),
}));

mock.module("server-only", () => ({}));
mock.module("@/components/navigation/AppLink", () => ({
  AppLink: ({ href, children, ...rest }: ComponentProps<"a">) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
mock.module("@workspace/ui/hooks/use-mobile", () => ({
  useIsMobile: () => false,
}));

let collectionsResult: CollectionSummary[] | ActionError = [];
let tracksResult: TrackSummary[] | ActionError = [];
let notesResult: NoteSummary[] | ActionError = [];
let countsResult: ProjectCounts | ActionError = {
  activeTracks: 4,
  archivedTracks: 1,
  activeSessions: 6,
  unassignedSets: 3,
  missingSamples: 2,
};

const cachedProjectCounts = mock<
  (projectId: number) => Promise<ProjectCounts | ActionError>
>(async () => countsResult);
const cachedProjectToday = mock(async () => {
  throw new Error("AppSidebarGroup must not call cachedProjectToday");
});

const serverData = await import("@/lib/server-data");
mock.module("@/lib/server-data", () => ({
  ...serverData,
  cachedCollectionSummaries: async () => collectionsResult,
  cachedTrackSummaries: async () => tracksResult,
  cachedMyNotes: async () => notesResult,
  cachedProjectCounts,
  cachedProjectToday,
}));

const { AppSidebarGroup } = await import("./AppSidebarGroup");
const { DEFAULT_POLICIES } = await import("@/lib/policies/policies");
const { PoliciesProvider } = await import("@/lib/policies/provider");
const { SettingsProvider } = await import("@/lib/settings/provider");
const { DEFAULT_EFFECTIVE_SETTINGS } = await import("@/lib/settings/effective");

const PROJECT: MyProject = {
  id: 1,
  name: "Canopy",
  description: null,
  image: null,
  role: "editor",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
} as MyProject;

const SAMPLE_COLLECTION: CollectionSummary = {
  id: 10,
  title: "LP1 Demos",
  artwork: null,
  tracks: [],
  updatedAt: "2026-01-02T00:00:00.000Z",
} as unknown as CollectionSummary;

const SAMPLE_TRACK: TrackSummary = {
  id: 20,
  title: "Glass Meadow",
  artwork: null,
  archivedAt: null,
  updatedAt: "2026-01-02T00:00:00.000Z",
} as unknown as TrackSummary;

const SAMPLE_NOTE: NoteSummary = {
  id: 30,
  title: "Chorus sketch",
  updatedAt: "2026-01-02T00:00:00.000Z",
  track: null,
} as unknown as NoteSummary;

function Shell({
  children,
  policies = DEFAULT_POLICIES,
}: {
  children: ReactNode;
  policies?: typeof DEFAULT_POLICIES;
}) {
  return (
    <SettingsProvider initial={DEFAULT_EFFECTIVE_SETTINGS} userId="u1">
      <PoliciesProvider policies={policies}>
        <MotionProvider>
          <TooltipProvider>
            <SidebarProvider>{children}</SidebarProvider>
          </TooltipProvider>
        </MotionProvider>
      </PoliciesProvider>
    </SettingsProvider>
  );
}

async function captureRedirect(
  fn: () => Promise<unknown>
): Promise<string | null> {
  try {
    await fn();
    return null;
  } catch (error) {
    if (error instanceof RedirectError) return error.url;
    throw error;
  }
}

beforeEach(() => {
  collectionsResult = [SAMPLE_COLLECTION];
  tracksResult = [SAMPLE_TRACK];
  notesResult = [SAMPLE_NOTE];
  countsResult = {
    activeTracks: 4,
    archivedTracks: 1,
    activeSessions: 6,
    unassignedSets: 3,
    missingSamples: 2,
  };
  cachedProjectCounts.mockClear();
  cachedProjectToday.mockClear();
  refresh.mockClear();
});

afterEach(cleanup);

describe("AppSidebarGroup project counts", () => {
  it("reads unassignedSets and missingSamples from cachedProjectCounts without calling cachedProjectToday", async () => {
    const expandedPolicies = {
      ...DEFAULT_POLICIES,
      shell: {
        ...DEFAULT_POLICIES.shell,
        sidebarSections: DEFAULT_POLICIES.shell.sidebarSections.map((s) => ({
          ...s,
          collapsed: false,
        })),
      },
    };
    const element = await AppSidebarGroup({ project: PROJECT });
    render(<Shell policies={expandedPolicies}>{element}</Shell>);

    expect(cachedProjectCounts).toHaveBeenCalledTimes(1);
    expect(cachedProjectCounts).toHaveBeenCalledWith(1);
    expect(cachedProjectToday).not.toHaveBeenCalled();

    expect(screen.getByText("3 unassigned")).toBeTruthy();
    expect(screen.getByRole("img", { name: "2 missing samples" })).toBeTruthy();
  });

  it("skips cachedProjectCounts for viewer role", async () => {
    const element = await AppSidebarGroup({
      project: { ...PROJECT, role: "viewer" },
    });
    render(<Shell>{element}</Shell>);

    expect(cachedProjectCounts).not.toHaveBeenCalled();
    expect(cachedProjectToday).not.toHaveBeenCalled();
  });
});

describe("AppSidebarGroup read error handling", () => {
  it("isolates a collections 500 ActionError inside Collections with Try again while keeping sibling sections and header links", async () => {
    collectionsResult = { error: "Internal server error", status: 500 };

    const element = await AppSidebarGroup({ project: PROJECT });
    render(<Shell>{element}</Shell>);

    expect(screen.getByRole("navigation", { name: "Project" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Collections" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "New collection" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Tracks" })).toBeTruthy();
    expect(screen.getByText("Studio")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Notebook" })).toBeTruthy();

    expect(screen.getByText("Glass Meadow")).toBeTruthy();
    expect(screen.getByText("Chorus sketch")).toBeTruthy();

    const alerts = screen.getAllByRole("alert");
    expect(alerts).toHaveLength(1);
    const alert = alerts[0]!;
    expect(alert.getAttribute("data-slot")).toBe("read-error-state");
    expect(alert.getAttribute("data-variant")).toBe("compact");

    const collectionsGroup = screen
      .getByRole("link", { name: "Collections" })
      .closest('[data-slot="sidebar-group"]');
    expect(collectionsGroup?.contains(alert)).toBe(true);

    const retryButton = within(alert).getByRole("button", {
      name: "Try again",
    });
    fireEvent.click(retryButton);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("renders an inline compact ReadErrorState inside Tracks on 500 ActionError instead of an empty list", async () => {
    tracksResult = { error: "Tracks unavailable", status: 500 };

    const element = await AppSidebarGroup({ project: PROJECT });
    render(<Shell>{element}</Shell>);

    expect(screen.getByRole("link", { name: "Tracks" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "New track" })).toBeTruthy();
    expect(screen.getByText("LP1 Demos")).toBeTruthy();
    expect(screen.getByText("Chorus sketch")).toBeTruthy();

    const alerts = screen.getAllByRole("alert");
    expect(alerts).toHaveLength(1);
    const alert = alerts[0]!;
    expect(alert.getAttribute("data-variant")).toBe("compact");

    const tracksGroup = screen
      .getByRole("link", { name: "Tracks" })
      .closest('[data-slot="sidebar-group"]');
    expect(tracksGroup?.contains(alert)).toBe(true);

    const retryButton = within(alert).getByRole("button", {
      name: "Try again",
    });
    fireEvent.click(retryButton);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("renders an inline compact ReadErrorState inside Notebook on 500 ActionError in project mode", async () => {
    notesResult = { error: "Notes unavailable", status: 500 };

    const element = await AppSidebarGroup({ project: PROJECT });
    render(<Shell>{element}</Shell>);

    expect(screen.getByRole("link", { name: "Notebook" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "New note" })).toBeTruthy();
    expect(screen.getByText("LP1 Demos")).toBeTruthy();
    expect(screen.getByText("Glass Meadow")).toBeTruthy();

    const alerts = screen.getAllByRole("alert");
    expect(alerts).toHaveLength(1);
    const alert = alerts[0]!;
    expect(alert.getAttribute("data-variant")).toBe("compact");

    const notebookGroup = screen
      .getByRole("link", { name: "Notebook" })
      .closest('[data-slot="sidebar-group"]');
    expect(notebookGroup?.contains(alert)).toBe(true);
    expect(
      within(alert).getByRole("button", { name: "Try again" })
    ).toBeTruthy();
  });

  it("renders an inline compact ReadErrorState in the workspace fallback when cachedMyNotes fails", async () => {
    notesResult = { error: "Notes unavailable", status: 500 };

    const element = await AppSidebarGroup({});
    render(<Shell>{element}</Shell>);

    expect(screen.getByRole("navigation", { name: "Workspace" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Notebook" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "New note" })).toBeTruthy();

    const alerts = screen.getAllByRole("alert");
    expect(alerts).toHaveLength(1);
    const alert = alerts[0]!;
    expect(alert.getAttribute("data-variant")).toBe("compact");
    expect(
      within(alert).getByRole("button", { name: "Try again" })
    ).toBeTruthy();
  });

  it("redirects to /auth/recover when any sidebar summary read returns 401", async () => {
    collectionsResult = { error: "Unauthorized", status: 401 };
    expect(
      await captureRedirect(() => AppSidebarGroup({ project: PROJECT }))
    ).toBe("/auth/recover");

    collectionsResult = [SAMPLE_COLLECTION];
    tracksResult = { error: "Unauthorized", status: 401 };
    expect(
      await captureRedirect(() => AppSidebarGroup({ project: PROJECT }))
    ).toBe("/auth/recover");

    tracksResult = [SAMPLE_TRACK];
    notesResult = { error: "Unauthorized", status: 401 };
    expect(
      await captureRedirect(() => AppSidebarGroup({ project: PROJECT }))
    ).toBe("/auth/recover");

    expect(await captureRedirect(() => AppSidebarGroup({}))).toBe(
      "/auth/recover"
    );
  });

  it("renders no alerts and preserves normal empty behavior for valid empty arrays", async () => {
    collectionsResult = [];
    tracksResult = [];
    notesResult = [];

    const { unmount } = render(
      <Shell>{await AppSidebarGroup({ project: PROJECT })}</Shell>
    );

    expect(screen.getByRole("link", { name: "Collections" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Tracks" })).toBeTruthy();
    expect(screen.getByText("Studio")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Notebook" })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    unmount();

    render(<Shell>{await AppSidebarGroup({})}</Shell>);
    expect(screen.getByRole("link", { name: "Notebook" })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
