import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import type { ComponentProps, ReactNode } from "react";

let projectId: number | null = 1;
mock.module("@/components/sidebar/SidebarDataProvider", () => ({
  useSidebarData: () => ({ projectId, loaded: null, retry: () => {} }),
}));
mock.module("@/components/jobs/JobsTray", () => ({ JobsTray: () => null }));
mock.module("@/components/navigation/AppLink", () => ({
  AppLink: ({
    children,
    ...rest
  }: ComponentProps<"a"> & { prefetch?: unknown }) => {
    const props = { ...rest };
    delete props.prefetch;
    return <a {...props}>{children}</a>;
  },
}));
mock.module("@/components/sidebar/LeaveProjectDropdownMenuItem", () => ({
  default: () => null,
  LeaveProjectScope: ({ children }: { children: ReactNode }) => children,
}));
const refresh = mock(() => {});
const router = { refresh };
const navigation = await import("next/navigation");
mock.module("next/navigation", () => ({
  ...navigation,
  usePathname: () => `/project/${projectId}`,
  useRouter: () => router,
}));

const { SidebarProvider } = await import("@workspace/ui/components/sidebar");
const { TooltipProvider } = await import("@workspace/ui/components/tooltip");
const { CommandPaletteProvider } =
  await import("@/components/command-palette/command-palette-context");
const { default: AppSidebarHeader } = await import("./AppSidebarHeader");

const PROJECTS = [
  { id: 1, name: "Low Tide", image: null, unreadComments: 0 },
  { id: 2, name: "Sketchbook", image: null, unreadComments: 0 },
];

const header = (projects = PROJECTS) => (
  <TooltipProvider>
    <CommandPaletteProvider>
      <SidebarProvider>
        <AppSidebarHeader projects={projects} />
      </SidebarProvider>
    </CommandPaletteProvider>
  </TooltipProvider>
);

beforeEach(() => {
  projectId = 1;
  refresh.mockClear();
});
afterEach(cleanup);

describe("AppSidebarHeader", () => {
  it("names the shell's project and links Home to it without a new server render", () => {
    const { rerender } = render(header());
    expect(screen.getByRole("button", { name: /Low Tide/ })).toBeTruthy();

    projectId = 2;
    rerender(header());
    expect(screen.getByRole("button", { name: /Sketchbook/ })).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Home" }).getAttribute("href")
    ).toBe("/project/2");
    expect(refresh).not.toHaveBeenCalled();
  });

  it("offers the project list, a new project and this project's settings and members", async () => {
    render(header());
    fireEvent.click(screen.getByRole("button", { name: /Low Tide/ }));

    const items = await screen.findAllByRole("menuitem");
    expect(
      items.map((item) => [item.textContent, item.getAttribute("href")])
    ).toEqual([
      ["LTLow Tide", "/project/1"],
      ["SSketchbook", "/project/2"],
      ["All projects", "/projects"],
      ["New project", "/project/new"],
      ["Project settings", "/settings/project/1"],
      ["Members", "/settings/project/1/members"],
    ]);
    expect(
      items
        .filter((item) => item.getAttribute("aria-current"))
        .map((item) => item.getAttribute("href"))
    ).toEqual(["/project/1"]);
  });

  it("says another project has unread comments, and how many each has", async () => {
    render(header([PROJECTS[0]!, { ...PROJECTS[1]!, unreadComments: 4 }]));
    fireEvent.click(
      screen.getByRole("button", {
        name: /Low Tide.*Unread comments in another project/,
      })
    );
    const items = await screen.findAllByRole("menuitem");
    expect(items[0]!.textContent).not.toContain("unread");
    expect(items[1]!.textContent).toContain("4 unread comments");
  });

  it("links to the project's feedback", () => {
    render(header());
    expect(
      screen.getByRole("link", { name: "Feedback" }).getAttribute("href")
    ).toBe("/project/1/feedback");
  });

  it("refreshes once for a project the list does not have yet", () => {
    projectId = 9;
    const { rerender } = render(header());
    rerender(header());
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});
