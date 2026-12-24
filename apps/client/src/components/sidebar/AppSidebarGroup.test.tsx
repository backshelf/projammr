import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import type { ComponentProps } from "react";
import { DEFAULT_POLICIES } from "@/lib/policies/policies";

const browserApiGet = mock();
mock.module("@/lib/browser-api", () => ({
  browserApi: { GET: browserApiGet },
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

mock.module("next/navigation", () => ({
  usePathname: () => routeState.pathname,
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
    className,
  }: {
    children: React.ReactNode;
    href: string;
    className?: string;
  }) => (
    <a href={href} className={className}>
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

const EXPANDED_POLICIES = {
  ...DEFAULT_POLICIES,
  shell: {
    ...DEFAULT_POLICIES.shell,
    sidebarSections: DEFAULT_POLICIES.shell.sidebarSections.map((section) => ({
      ...section,
      collapsed: false,
    })),
  },
};

function renderSidebarGroup(currentProjectId: number | null = 7) {
  return render(
    <TooltipProvider>
      <PoliciesProvider policies={EXPANDED_POLICIES}>
        <SettingsProvider initial={effectiveSettings({}, "test")} userId="u1">
          <SidebarProvider>
            <AppSidebarGroup currentProjectId={currentProjectId} />
          </SidebarProvider>
        </SettingsProvider>
      </PoliciesProvider>
    </TooltipProvider>
  );
}

beforeEach(() => {
  browserApiGet.mockReset();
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

  it("renders skeleton first and loads collections, tracks, studio counters, and notes on desktop", async () => {
    setViewportWidth(1280);
    browserApiGet.mockImplementation(async (path: string) => {
      switch (path) {
        case "/api/projects/{id}":
          return okResponse({
            id: 7,
            name: "Harbor",
            role: "editor",
            image: null,
          });
        case "/api/projects/{id}/collections/summary":
          return okResponse([
            {
              id: 11,
              title: "Summer EP",
              trackCount: 3,
              artwork: null,
            },
          ]);
        case "/api/projects/{id}/tracks/summary":
          return okResponse([
            {
              id: 21,
              title: "Low Tide",
              archivedAt: null,
              artwork: null,
            },
          ]);
        case "/api/notes":
          return okResponse([
            {
              id: 31,
              title: "Verse 1",
              updatedAt: "2026-01-01T00:00:00Z",
              track: null,
            },
          ]);
        case "/api/projects/{id}/today":
          return okResponse({
            unassignedSets: { total: 4 },
            missingSamples: 2,
          });
        default:
          return {
            error: { message: "unexpected" },
            response: new Response(null, { status: 404 }),
          };
      }
    });

    const { container } = renderSidebarGroup(7);
    expect(
      container.querySelector('[data-slot="sidebar-groups-skeleton"]')
    ).not.toBeNull();

    await waitFor(() => {
      expect(screen.getByText("Summer EP")).toBeTruthy();
      expect(screen.getByText("Low Tide")).toBeTruthy();
      expect(screen.getByText("Verse 1")).toBeTruthy();
      expect(screen.getByText("4 unassigned")).toBeTruthy();
      expect(screen.getByLabelText("2 missing samples")).toBeTruthy();
    });
  });

  it("renders fallback error message when collections fail to load on desktop", async () => {
    setViewportWidth(1280);
    browserApiGet.mockImplementation(async (path: string) => {
      if (path === "/api/projects/{id}/collections/summary") {
        return {
          error: { message: "Server error" },
          response: new Response(null, { status: 500 }),
        };
      }
      if (path === "/api/projects/{id}") {
        return okResponse({
          id: 7,
          name: "Harbor",
          role: "viewer",
          image: null,
        });
      }
      return okResponse([]);
    });

    renderSidebarGroup(7);

    await waitFor(() => {
      expect(screen.getByText("Could not retrieve collections")).toBeTruthy();
    });
  });
});
