import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, jest, mock } from "bun:test";
import { advanceTimersByTimeAsync } from "@workspace/test/timers";
import type { SidebarSection } from "@/lib/policies/shell";
import { MotionProvider } from "@workspace/ui/components/motion-provider";
import { SidebarProvider } from "@workspace/ui/components/sidebar";
import { TooltipProvider } from "@workspace/ui/components/tooltip";
import { useState, type ComponentProps, type ReactNode } from "react";

const PATCH = mock(async () => ({
  data: {},
  response: new Response(null, { status: 200 }),
}));
mock.module("@/lib/browser-api", () => ({ browserApi: { PATCH } }));

mock.module("next/link", () => ({
  __esModule: true,
  default: function StubLink({
    href,
    children,
    ...rest
  }: ComponentProps<"a"> & { href: unknown }) {
    return (
      <a href={typeof href === "string" ? href : ""} {...rest}>
        {children}
      </a>
    );
  },
  // Not a real hook, just a stub matching the shape `next/link` exports.
  useLinkStatus: () => ({ pending: false }),
}));

const { CollapsibleGroup } = await import("./CollapsibleGroup");
const { SidebarSections } = await import("./SidebarSections");
const { DEFAULT_POLICIES } = await import("@/lib/policies/policies");
const { PoliciesProvider } = await import("@/lib/policies/provider");
const { SettingsProvider } = await import("@/lib/settings/provider");
const { DEFAULT_EFFECTIVE_SETTINGS } = await import("@/lib/settings/effective");

afterEach(() => {
  cleanup();
  PATCH.mockClear();
  jest.useRealTimers();
});

function Shell({
  sidebarSections,
  children,
}: {
  sidebarSections?: SidebarSection[];
  children: ReactNode;
}) {
  const policies = sidebarSections
    ? {
        ...DEFAULT_POLICIES,
        shell: { ...DEFAULT_POLICIES.shell, sidebarSections },
      }
    : DEFAULT_POLICIES;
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

const section = (label: string) => ({
  label,
  hrefAll: `/${label.toLowerCase()}`,
  children: <p>{label} list</p>,
});

const ALL = {
  collections: section("Collections"),
  tracks: section("Tracks"),
  studio: {
    label: "Studio",
    separator: true,
    startsCollapsed: true,
    children: <p>Studio list</p>,
  },
  notebook: { ...section("Notebook"), separator: true, hint: "Personal" },
};

const headings = () =>
  screen
    .getAllByText(/^(Collections|Tracks|Studio|Notebook)$/)
    .map((node) => node.textContent);

const toggle = (label: string) =>
  act(async () => {
    fireEvent.click(
      screen.getByRole("button", {
        name: new RegExp(`(Collapse|Expand) ${label}`),
      })
    );
  });

describe("CollapsibleGroup", () => {
  it("delegates collapse state to its owner and round-trips toggles", async () => {
    const onCollapsedChange = mock();
    const { unmount } = render(
      <Shell>
        <CollapsibleGroup
          label="Tracks"
          collapsed
          onCollapsedChange={onCollapsedChange}
        >
          <p>Tracks list</p>
        </CollapsibleGroup>
      </Shell>
    );

    await toggle("Tracks");
    expect(onCollapsedChange).toHaveBeenCalledWith(false);
    expect(screen.getByRole("button", { name: "Expand Tracks" })).toBeTruthy();
    unmount();

    function Owner() {
      const [collapsed, setCollapsed] = useState(false);
      return (
        <CollapsibleGroup
          label="Tracks"
          collapsed={collapsed}
          onCollapsedChange={setCollapsed}
        >
          <p>Tracks list</p>
        </CollapsibleGroup>
      );
    }
    render(
      <Shell>
        <Owner />
      </Shell>
    );

    await toggle("Tracks");
    expect(screen.getByRole("button", { name: "Expand Tracks" })).toBeTruthy();

    await toggle("Tracks");
    expect(
      screen.getByRole("button", { name: "Collapse Tracks" })
    ).toBeTruthy();
    expect(screen.getByText("Tracks list")).toBeTruthy();
  });

  it("offers its create action as one link, not a link nested in a button", () => {
    render(
      <Shell>
        <CollapsibleGroup
          label="Tracks"
          hrefNew="/tracks/new"
          newLabel="New track"
          collapsed={false}
          onCollapsedChange={mock()}
        >
          <p>Tracks list</p>
        </CollapsibleGroup>
      </Shell>
    );

    const create = screen.getByRole("link", { name: "New track" });
    expect(create.getAttribute("href")).toBe("/tracks/new");
    expect(create.closest("button")).toBeNull();
  });
});

describe("SidebarSections", () => {
  it("orders, hides, and folds sections per policy and ignores unprovided sections", () => {
    const { unmount } = render(
      <Shell>
        <SidebarSections sections={ALL} />
      </Shell>
    );
    expect(headings()).toEqual(["Collections", "Tracks", "Studio", "Notebook"]);
    expect(
      screen
        .getAllByRole("button", { name: /^Expand/ })
        .map((b) => b.getAttribute("aria-label"))
    ).toEqual(["Expand Studio"]);
    unmount();

    const { unmount: unmountCustom } = render(
      <Shell
        sidebarSections={[
          { id: "studio", shown: true, collapsed: true },
          { id: "tracks", shown: true, collapsed: false },
          { id: "collections", shown: false, collapsed: false },
          { id: "notebook", shown: true, collapsed: false },
        ]}
      >
        <SidebarSections sections={ALL} />
      </Shell>
    );
    expect(headings()).toEqual(["Studio", "Tracks", "Notebook"]);
    expect(screen.getByRole("button", { name: "Expand Studio" })).toBeTruthy();
    unmountCustom();

    render(
      <Shell>
        <SidebarSections sections={{ notebook: ALL.notebook }} />
      </Shell>
    );
    expect(headings()).toEqual(["Notebook"]);
  });

  it("folds a section at once and saves the fold to the viewer's setting, quick toggles as one write", async () => {
    jest.useFakeTimers();
    render(
      <Shell>
        <SidebarSections sections={ALL} />
      </Shell>
    );

    await toggle("Tracks");
    expect(screen.getByRole("button", { name: "Expand Tracks" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Expand Studio" })).toBeTruthy();

    await toggle("Studio");
    await toggle("Tracks");
    expect(
      screen.getByRole("button", { name: "Collapse Tracks" })
    ).toBeTruthy();
    expect(PATCH).not.toHaveBeenCalled();

    await act(async () => {
      await advanceTimersByTimeAsync(300);
    });
    expect(PATCH).toHaveBeenCalledTimes(1);
    expect(PATCH.mock.calls[0]).toMatchObject([
      "/api/settings/{scope}/{id}",
      {
        params: { path: { scope: "user", id: "u1" } },
        body: {
          "layout.sidebarSections": [
            { id: "pinned", shown: true, collapsed: false },
            { id: "collections", shown: true, collapsed: false },
            { id: "tracks", shown: true, collapsed: false },
            { id: "studio", shown: true, collapsed: false },
            { id: "notebook", shown: true, collapsed: false },
          ],
        },
      },
    ]);
  });
});
