import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import {
  Fragment,
  type ComponentProps,
  type ComponentType,
  type ReactNode,
} from "react";
import { notifyInvalidated } from "@/lib/mutation";
import { DEFAULT_POLICIES, type Policies } from "@/lib/policies/policies";

const browserApiGet = mock();
const browserApiPut = mock();
const browserApiDelete = mock();
mock.module("@/lib/browser-api", () => ({
  browserApi: {
    GET: browserApiGet,
    PUT: browserApiPut,
    DELETE: browserApiDelete,
  },
}));
const toast = { success: mock(), error: mock() };
mock.module("sonner", () => ({ toast }));
mock.module("@/components/music-player/PlayAffordance", () => ({
  PlayAffordance: ({ title }: { title?: string }) => (
    <button type="button">{`Play ${title}`}</button>
  ),
}));

const routeState: {
  pathname: string;
  current: { projectId: number; route: { kind: "project" } } | null;
} = {
  pathname: "/project/7",
  current: { projectId: 7, route: { kind: "project" } },
};

mock.module("@/hooks/use-current-route", () => ({
  useCurrentRoute: () => routeState.current,
}));

const routerReplace = mock(() => {});
const routerRefresh = mock(() => {});
// One object for every render, as Next's own router is.
const router = {
  refresh: routerRefresh,
  replace: routerReplace,
  push: mock(() => {}),
};
const navigation = await import("next/navigation");
mock.module("next/navigation", () => ({
  ...navigation,
  usePathname: () => routeState.pathname,
  useRouter: () => router,
}));

mock.module("@/components/navigation/AppLink", () => ({
  AppLink: ({ children, ...props }: ComponentProps<"a">) => (
    <a {...props}>{children}</a>
  ),
}));

mock.module("@/components/sidebar/SidebarNavLink", () => ({
  SidebarNavLink: ({
    children,
    href,
    title,
    className,
  }: {
    children: React.ReactNode;
    href: string;
    title?: string;
    className?: string;
  }) => (
    <a href={href} title={title} className={className}>
      {children}
    </a>
  ),
}));

mock.module("@/components/sidebar/SidebarCollectionItem", () => ({
  SidebarCollectionItem: ({
    collection,
  }: {
    collection: { id: number; title: string };
  }) => <li>{collection.title}</li>,
}));

const { PoliciesProvider } = await import("@/lib/policies/provider");
const { SettingsProvider } = await import("@/lib/settings/provider");
const { effectiveSettings } = await import("@/lib/settings/effective");
const { SidebarProvider } = await import("@workspace/ui/components/sidebar");
const { TooltipProvider } = await import("@workspace/ui/components/tooltip");
const { CurrentProjectProvider } =
  await import("@/components/layout/CurrentProjectProvider");
const { PinsProvider } = await import("@/components/pins/PinsProvider");
const { PinButton } = await import("@/components/pins/PinButton");
const { SidebarDataProvider } =
  await import("@/components/sidebar/SidebarDataProvider");
const { AppSidebarGroup } =
  await import("@/components/sidebar/AppSidebarGroup");

const originalMatchMedia = window.matchMedia;
const originalInnerWidth = window.innerWidth;

function setViewportWidth(width: number) {
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    writable: true,
    value: width,
  });
  window.matchMedia = ((query: string) => ({
    matches: query.includes("768") ? width < 768 : false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => true,
  })) as unknown as typeof window.matchMedia;
}

function okResponse<T>(data: T) {
  return { data, response: new Response(null, { status: 200 }) };
}

function errorResponse(status: number, message = "Server error") {
  return {
    error: { message },
    response: new Response(null, { status }),
  };
}

const EXPANDED_POLICIES: Policies = {
  ...DEFAULT_POLICIES,
  shell: {
    ...DEFAULT_POLICIES.shell,
    sidebarSections: DEFAULT_POLICIES.shell.sidebarSections.map((section) => ({
      ...section,
      collapsed: false,
    })),
  },
};

const SHELL_PROJECTS = new Map<number | null, { id: number | null }>();
/** One object per project for the whole file, as one server render gives. */
function shellProject(id: number | null) {
  const held = SHELL_PROJECTS.get(id) ?? { id };
  SHELL_PROJECTS.set(id, held);
  return held;
}

function sidebarGroup(
  currentProjectId: number | null,
  renderId = "first",
  Pins: ComponentType<{ children: ReactNode }> = Fragment,
  policies = EXPANDED_POLICIES
) {
  return (
    <TooltipProvider>
      <PoliciesProvider policies={policies}>
        <SettingsProvider initial={effectiveSettings({}, "test")} userId="u1">
          <SidebarProvider>
            <CurrentProjectProvider shell={shellProject(currentProjectId)}>
              <SidebarDataProvider renderId={renderId}>
                <Pins>
                  <AppSidebarGroup />
                </Pins>
              </SidebarDataProvider>
            </CurrentProjectProvider>
          </SidebarProvider>
        </SettingsProvider>
      </PoliciesProvider>
    </TooltipProvider>
  );
}

function renderSidebarGroup(currentProjectId: number | null = 7) {
  return render(sidebarGroup(currentProjectId));
}

const SAMPLE_PROJECT = {
  id: 7,
  name: "Harbor",
  role: "editor",
  image: null,
};

const SAMPLE_COLLECTION = {
  id: 11,
  title: "Summer EP",
  trackCount: 3,
  artwork: null,
};

const SAMPLE_TRACK = {
  id: 21,
  title: "Low Tide",
  archivedAt: null,
  artwork: null,
  lastSaveAt: "2026-01-01T00:00:00Z",
};

const SAMPLE_NOTE = {
  id: 31,
  title: "Verse 1",
  updatedAt: "2026-01-01T00:00:00Z",
  track: null,
};

const SAMPLE_COUNTS = {
  activeTracks: 4,
  archivedTracks: 1,
  archivedCollections: 0,
  activeSessions: 6,
  unassignedSets: 4,
  missingSamples: 2,
  hasSets: true,
};

function defaultDesktopHandler(
  overrides: Partial<Record<string, () => unknown>> = {}
) {
  return async (path: string) => {
    if (overrides[path]) return overrides[path]!();
    switch (path) {
      case "/api/projects/{id}":
        return okResponse(SAMPLE_PROJECT);
      case "/api/projects/{id}/collections/summary":
        return okResponse([SAMPLE_COLLECTION]);
      case "/api/projects/{id}/tracks/summary":
        return okResponse([SAMPLE_TRACK]);
      case "/api/notes":
        return okResponse([SAMPLE_NOTE]);
      case "/api/projects/{id}/counts":
        return okResponse(SAMPLE_COUNTS);
      case "/api/projects/{id}/pins":
        return okResponse([]);
      case "/api/projects/{id}/statuses":
        return okResponse([]);
      default:
        return errorResponse(404, "unexpected");
    }
  };
}

beforeEach(() => {
  browserApiGet.mockReset();
  routerReplace.mockClear();
  routerRefresh.mockClear();
  routeState.pathname = "/project/7";
  routeState.current = { projectId: 7, route: { kind: "project" } };
});

afterEach(() => {
  cleanup();
  window.matchMedia = originalMatchMedia;
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    writable: true,
    value: originalInnerWidth,
  });
});

describe("AppSidebarGroup", () => {
  it("does not fetch sidebar data below 768px (mobile viewport)", () => {
    setViewportWidth(390);
    const { container } = renderSidebarGroup(7);

    expect(browserApiGet).not.toHaveBeenCalled();
    expect(
      container.querySelector('[data-slot="sidebar-groups-skeleton"]')
    ).not.toBeNull();
  });

  /** The titles listed under a section heading, without its "Show all". */
  const listed = (heading: string) => {
    const group = screen
      .getByText(heading)
      .closest<HTMLElement>('[data-slot="sidebar-group"]')!;
    return within(group)
      .queryAllByRole("link")
      .map((link) => link.textContent)
      .filter(
        (text) => text && text !== heading && !text.startsWith("Show all")
      );
  };

  it("lists pins first, in pin order, and leaves pinned tracks out of the recent ones", async () => {
    setViewportWidth(1280);
    browserApiGet.mockImplementation(
      defaultDesktopHandler({
        "/api/projects/{id}/tracks/summary": () =>
          okResponse([
            SAMPLE_TRACK,
            { ...SAMPLE_TRACK, id: 22, title: "Reef" },
          ]),
        "/api/projects/{id}/pins": () =>
          okResponse([
            { kind: "track", id: 22 },
            { kind: "collection", id: 11 },
            { kind: "track", id: 999 },
          ]),
      })
    );
    render(sidebarGroup(7, "first", PinsProvider));

    await waitFor(() =>
      expect(listed("Pinned")).toEqual(["Reef", "Summer EP"])
    );
    expect(listed("Recent tracks")).toEqual(["Low Tide"]);
    expect(
      screen
        .getByText("Pinned")
        .compareDocumentPosition(screen.getByText("Collections"))
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("leaves pins on archived things out, and lists them again once unarchived", async () => {
    setViewportWidth(1280);
    const pinnedWhile = async (archivedAt: string | null) => {
      browserApiGet.mockImplementation(
        defaultDesktopHandler({
          "/api/projects/{id}/collections/summary": () =>
            okResponse([{ ...SAMPLE_COLLECTION, archivedAt }]),
          "/api/projects/{id}/tracks/summary": () =>
            okResponse([
              { ...SAMPLE_TRACK, archivedAt },
              { ...SAMPLE_TRACK, id: 22, title: "Reef" },
            ]),
          "/api/projects/{id}/pins": () =>
            okResponse([
              { kind: "track", id: 22 },
              { kind: "track", id: 21 },
              { kind: "collection", id: 11 },
            ]),
        })
      );
      render(sidebarGroup(7, "first", PinsProvider));
      await waitFor(() => expect(listed("Pinned")).not.toEqual([]));
      const titles = listed("Pinned");
      cleanup();
      return titles;
    };

    expect(await pinnedWhile("2026-09-01T00:00:00.000Z")).toEqual(["Reef"]);
    expect(await pinnedWhile(null)).toEqual(["Reef", "Low Tide", "Summer EP"]);
  });

  it("shows a new pin at once and takes it back when the server refuses it", async () => {
    setViewportWidth(1280);
    browserApiGet.mockImplementation(defaultDesktopHandler());
    let answer: (value: unknown) => void = () => {};
    browserApiPut.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      })
    );
    render(
      sidebarGroup(7, "first", ({ children }) => (
        <PinsProvider>
          {children}
          <PinButton kind="track" id={21} title="Low Tide" />
        </PinsProvider>
      ))
    );
    await waitFor(() => expect(listed("Recent tracks")).toEqual(["Low Tide"]));

    fireEvent.click(screen.getByRole("button", { name: "Pin" }));
    expect(listed("Pinned")).toEqual(["Low Tide"]);
    expect(screen.getByRole("button", { name: "Unpin" })).toBeTruthy();

    await act(async () => answer(errorResponse(500)));
    await waitFor(() => expect(screen.queryByText("Pinned")).toBeNull());
    expect(toast.error).toHaveBeenCalledWith("Could not pin “Low Tide”");
  });

  it("renders skeleton first and loads collections, tracks, studio counters, and notes on desktop", async () => {
    setViewportWidth(1280);
    browserApiGet.mockImplementation(defaultDesktopHandler());

    const { container } = renderSidebarGroup(7);
    expect(
      container.querySelector('[data-slot="sidebar-groups-skeleton"]')
    ).not.toBeNull();

    await waitFor(() => {
      expect(screen.getByText("Summer EP")).toBeTruthy();
      expect(screen.getByTitle(/^Low Tide · Last save /)).toBeTruthy();
      expect(screen.getByText("Verse 1")).toBeTruthy();
      expect(screen.getByText("4 unassigned")).toBeTruthy();
      expect(
        screen.getByText("2 missing").closest("a")?.getAttribute("href")
      ).toBe("/project/7/samples?show=missing&library=1");
    });

    const paths = browserApiGet.mock.calls.map(([path]) => path);
    expect(paths).toContain("/api/projects/{id}/counts");
    expect(paths).not.toContain("/api/projects/{id}/today");
  });

  it("skips project counts fetch for viewer role", async () => {
    setViewportWidth(1280);
    browserApiGet.mockImplementation(
      defaultDesktopHandler({
        "/api/projects/{id}": () =>
          okResponse({ ...SAMPLE_PROJECT, role: "viewer" }),
      })
    );

    renderSidebarGroup(7);

    await waitFor(() => {
      expect(screen.getByText("Summer EP")).toBeTruthy();
      expect(screen.getByText("Low Tide")).toBeTruthy();
    });

    const paths = browserApiGet.mock.calls.map(([path]) => path);
    expect(paths).not.toContain("/api/projects/{id}/counts");
    expect(paths).not.toContain("/api/projects/{id}/today");
  });

  it("starts Studio open once the project has a set, and folded before", async () => {
    setViewportWidth(1280);
    browserApiGet.mockImplementation(defaultDesktopHandler());
    const { unmount } = render(
      sidebarGroup(7, "first", Fragment, DEFAULT_POLICIES)
    );
    expect(
      await screen.findByRole("button", { name: "Collapse Studio" })
    ).toBeTruthy();
    unmount();

    browserApiGet.mockImplementation(
      defaultDesktopHandler({
        "/api/projects/{id}/counts": () =>
          okResponse({ ...SAMPLE_COUNTS, hasSets: false }),
      })
    );
    render(sidebarGroup(7, "first", Fragment, DEFAULT_POLICIES));
    expect(
      await screen.findByRole("button", { name: "Expand Studio" })
    ).toBeTruthy();
    // The list is folded away, so its heading says what waits inside.
    expect(screen.queryByRole("link", { name: "Repositories" })).toBeNull();
    expect(screen.getByText("4 unassigned")).toBeTruthy();
    expect(screen.getByRole("img", { name: "2 samples missing" })).toBeTruthy();
  });

  it("reloads only the notes when a note is written, without a route refresh", async () => {
    setViewportWidth(1280);
    let note = SAMPLE_NOTE;
    browserApiGet.mockImplementation(
      defaultDesktopHandler({ "/api/notes": () => okResponse([note]) })
    );
    renderSidebarGroup(7);
    await screen.findByText("Verse 1");

    note = { ...SAMPLE_NOTE, title: "Halogen" };
    browserApiGet.mockClear();
    await act(async () => notifyInvalidated("notes"));

    expect(screen.getByText("Halogen")).toBeTruthy();
    expect(browserApiGet.mock.calls.map(([path]) => path)).toEqual([
      "/api/notes",
    ]);
    expect(routerRefresh).not.toHaveBeenCalled();
  });

  it("reloads when a route refresh renders the shell again, and not on a plain navigation", async () => {
    setViewportWidth(1280);
    let track = SAMPLE_TRACK;
    let counts = SAMPLE_COUNTS;
    browserApiGet.mockImplementation(
      defaultDesktopHandler({
        "/api/projects/{id}/tracks/summary": () => okResponse([track]),
        "/api/projects/{id}/counts": () => okResponse(counts),
      })
    );
    const { container, rerender } = renderSidebarGroup(7);
    await screen.findByText("Low Tide");
    const reads = browserApiGet.mock.calls.length;

    routeState.pathname = "/project/7/track/21";
    await act(async () => rerender(sidebarGroup(7)));
    expect(browserApiGet).toHaveBeenCalledTimes(reads);

    // The track is renamed and a set assigned in place, on the same page.
    track = { ...SAMPLE_TRACK, title: "High Tide" };
    counts = { ...SAMPLE_COUNTS, unassignedSets: 3 };
    rerender(sidebarGroup(7, "second"));
    expect(
      container.querySelector('[data-slot="sidebar-groups-skeleton"]')
    ).toBeNull();
    await screen.findByText("High Tide");
    expect(screen.queryByText("Low Tide")).toBeNull();
    expect(screen.getByText("3 unassigned")).toBeTruthy();
  });

  it("shows the notebook alone for a project that is gone or closed to the reader", async () => {
    setViewportWidth(1280);
    const gone = () => errorResponse(404, "Not found");
    browserApiGet.mockImplementation(
      defaultDesktopHandler({
        "/api/projects/{id}": gone,
        "/api/projects/{id}/collections/summary": gone,
        "/api/projects/{id}/tracks/summary": gone,
        "/api/projects/{id}/statuses": gone,
      })
    );

    renderSidebarGroup(7);

    expect(await screen.findByText("Verse 1")).toBeTruthy();
    expect(screen.queryAllByRole("alert")).toEqual([]);
    expect(screen.queryByRole("link", { name: "Collections" })).toBeNull();
  });

  it("isolates a collections 500 error inside Collections with Try again while keeping sibling sections and header links", async () => {
    setViewportWidth(1280);
    let failCollections = true;
    browserApiGet.mockImplementation(
      defaultDesktopHandler({
        "/api/projects/{id}/collections/summary": () =>
          failCollections
            ? errorResponse(500, "Internal server error")
            : okResponse([SAMPLE_COLLECTION]),
      })
    );

    renderSidebarGroup(7);

    await waitFor(() => {
      expect(screen.getByRole("navigation", { name: "Project" })).toBeTruthy();
      expect(screen.getByRole("link", { name: "Collections" })).toBeTruthy();
      expect(screen.getByRole("link", { name: "New collection" })).toBeTruthy();
      expect(screen.getByRole("link", { name: "Recent tracks" })).toBeTruthy();
      expect(screen.getByText("Studio")).toBeTruthy();
      expect(screen.getByRole("link", { name: "Notebook" })).toBeTruthy();
      expect(screen.getByText("Low Tide")).toBeTruthy();
      expect(screen.getByText("Verse 1")).toBeTruthy();
    });

    const alerts = screen.getAllByRole("alert");
    expect(alerts).toHaveLength(1);
    const alert = alerts[0]!;
    expect(alert.getAttribute("data-slot")).toBe("read-error-state");
    expect(alert.getAttribute("data-variant")).toBe("compact");

    const collectionsGroup = screen
      .getByRole("link", { name: "Collections" })
      .closest('[data-slot="sidebar-group"]');
    expect(collectionsGroup?.contains(alert)).toBe(true);

    failCollections = false;
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));

    await waitFor(() => {
      expect(screen.getByText("Summer EP")).toBeTruthy();
      expect(screen.queryByRole("alert")).toBeNull();
    });
  });

  it("renders an inline compact ReadErrorState inside Tracks on 500 error instead of an empty list", async () => {
    setViewportWidth(1280);
    let failTracks = true;
    browserApiGet.mockImplementation(
      defaultDesktopHandler({
        "/api/projects/{id}/tracks/summary": () =>
          failTracks
            ? errorResponse(500, "Tracks unavailable")
            : okResponse([SAMPLE_TRACK]),
      })
    );

    renderSidebarGroup(7);

    await waitFor(() => {
      expect(screen.getByRole("link", { name: "Recent tracks" })).toBeTruthy();
      expect(screen.getByRole("link", { name: "New track" })).toBeTruthy();
      expect(screen.getByText("Summer EP")).toBeTruthy();
      expect(screen.getByText("Verse 1")).toBeTruthy();
    });

    const alerts = screen.getAllByRole("alert");
    expect(alerts).toHaveLength(1);
    const alert = alerts[0]!;
    expect(alert.getAttribute("data-variant")).toBe("compact");

    const tracksGroup = screen
      .getByRole("link", { name: "Recent tracks" })
      .closest('[data-slot="sidebar-group"]');
    expect(tracksGroup?.contains(alert)).toBe(true);

    failTracks = false;
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));

    await waitFor(() => {
      expect(screen.getByText("Low Tide")).toBeTruthy();
      expect(screen.queryByRole("alert")).toBeNull();
    });
  });

  it("renders an inline compact ReadErrorState inside Notebook on 500 error in project mode", async () => {
    setViewportWidth(1280);
    browserApiGet.mockImplementation(
      defaultDesktopHandler({
        "/api/notes": () => errorResponse(500, "Notes unavailable"),
      })
    );

    renderSidebarGroup(7);

    await waitFor(() => {
      expect(screen.getByRole("link", { name: "Notebook" })).toBeTruthy();
      expect(screen.getByRole("link", { name: "New note" })).toBeTruthy();
      expect(screen.getByText("Summer EP")).toBeTruthy();
      expect(screen.getByText("Low Tide")).toBeTruthy();
    });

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

  it("renders an inline compact ReadErrorState in the workspace fallback when notes fail", async () => {
    setViewportWidth(1280);
    routeState.pathname = "/notes";
    routeState.current = null;
    browserApiGet.mockImplementation(
      defaultDesktopHandler({
        "/api/notes": () => errorResponse(500, "Notes unavailable"),
      })
    );

    renderSidebarGroup(null);

    await waitFor(() => {
      expect(
        screen.getByRole("navigation", { name: "Workspace" })
      ).toBeTruthy();
      expect(screen.getByRole("link", { name: "Notebook" })).toBeTruthy();
      expect(screen.getByRole("link", { name: "New note" })).toBeTruthy();
    });

    const alerts = screen.getAllByRole("alert");
    expect(alerts).toHaveLength(1);
    const alert = alerts[0]!;
    expect(alert.getAttribute("data-variant")).toBe("compact");
    expect(
      within(alert).getByRole("button", { name: "Try again" })
    ).toBeTruthy();
  });

  it("redirects to /auth/recover when any sidebar summary read returns 401", async () => {
    setViewportWidth(1280);

    browserApiGet.mockImplementation(
      defaultDesktopHandler({
        "/api/projects/{id}/collections/summary": () =>
          errorResponse(401, "Unauthorized"),
      })
    );
    const first = renderSidebarGroup(7);
    await waitFor(() => {
      expect(routerReplace).toHaveBeenCalledWith("/auth/recover");
    });
    first.unmount();
    routerReplace.mockClear();

    browserApiGet.mockImplementation(
      defaultDesktopHandler({
        "/api/projects/{id}/tracks/summary": () =>
          errorResponse(401, "Unauthorized"),
      })
    );
    const second = renderSidebarGroup(7);
    await waitFor(() => {
      expect(routerReplace).toHaveBeenCalledWith("/auth/recover");
    });
    second.unmount();
    routerReplace.mockClear();

    browserApiGet.mockImplementation(
      defaultDesktopHandler({
        "/api/notes": () => errorResponse(401, "Unauthorized"),
      })
    );
    const third = renderSidebarGroup(7);
    await waitFor(() => {
      expect(routerReplace).toHaveBeenCalledWith("/auth/recover");
    });
    third.unmount();
    routerReplace.mockClear();

    routeState.pathname = "/notes";
    routeState.current = null;
    renderSidebarGroup(null);
    await waitFor(() => {
      expect(routerReplace).toHaveBeenCalledWith("/auth/recover");
    });
  });

  it("renders no alerts and preserves normal empty behavior for valid empty arrays", async () => {
    setViewportWidth(1280);
    browserApiGet.mockImplementation(
      defaultDesktopHandler({
        "/api/projects/{id}/collections/summary": () => okResponse([]),
        "/api/projects/{id}/tracks/summary": () => okResponse([]),
        "/api/notes": () => okResponse([]),
      })
    );

    const { unmount } = renderSidebarGroup(7);

    await waitFor(() => {
      expect(screen.getByRole("link", { name: "Collections" })).toBeTruthy();
      expect(screen.getByRole("link", { name: "Recent tracks" })).toBeTruthy();
      expect(screen.getByText("Studio")).toBeTruthy();
      expect(screen.getByRole("link", { name: "Notebook" })).toBeTruthy();
    });
    expect(screen.queryByRole("alert")).toBeNull();
    unmount();

    routeState.pathname = "/notes";
    routeState.current = null;
    renderSidebarGroup(null);

    await waitFor(() => {
      expect(screen.getByRole("link", { name: "Notebook" })).toBeTruthy();
    });
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
