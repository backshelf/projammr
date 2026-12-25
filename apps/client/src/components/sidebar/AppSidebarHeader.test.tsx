import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import type { ReceivedInvite } from "@workspace/api/api";
import type { ComponentProps } from "react";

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
mock.module("@/actions/members", () => ({ leaveProject: mock() }));
const acceptReceivedInvite = mock(async () => ({ projectId: 5 }));
const declineReceivedInvite = mock(async () => ({ declined: true }));
mock.module("@/actions/received-invites", () => ({
  acceptReceivedInvite,
  declineReceivedInvite,
}));
const refresh = mock(() => {});
const push = mock(() => {});
const router = { refresh, push };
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
  {
    id: 1,
    name: "Low Tide",
    image: null,
    role: "editor" as const,
    unreadComments: 0,
  },
  {
    id: 2,
    name: "Sketchbook",
    image: null,
    role: "owner" as const,
    unreadComments: 0,
  },
];

let invites: ReceivedInvite[] = [];

const header = (projects = PROJECTS) => (
  <TooltipProvider>
    <CommandPaletteProvider>
      <SidebarProvider>
        <AppSidebarHeader projects={projects} invites={invites} />
      </SidebarProvider>
    </CommandPaletteProvider>
  </TooltipProvider>
);

beforeEach(() => {
  projectId = 1;
  invites = [];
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
      ["Leave project", null],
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

  it("tells the owner why they cannot leave, before they try", async () => {
    projectId = 2;
    render(header());
    fireEvent.click(screen.getByRole("button", { name: /Sketchbook/ }));

    const leave = await screen.findByRole("menuitem", {
      name: /^Leave project.*Make someone else the owner first/,
    });
    fireEvent.click(leave);
    expect(leave.getAttribute("aria-disabled")).toBe("true");
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("lists the invites waiting for the reader, to answer there", async () => {
    invites = [
      {
        id: 4,
        projectName: "People Band",
        role: "viewer",
        invitedByName: "Olive",
        expiresAt: "9999-01-01T00:00:00.000Z",
      },
    ];
    render(header());
    expect(screen.getByRole("img", { name: "1 invite" })).toBeTruthy();
    const open = () =>
      fireEvent.click(screen.getByRole("button", { name: /Low Tide/ }));

    open();
    fireEvent.click(
      await screen.findByRole("menuitem", {
        name: "Decline the invite to People Band",
      })
    );
    await waitFor(() => expect(declineReceivedInvite).toHaveBeenCalledWith(4));

    open();
    fireEvent.click(
      await screen.findByRole("menuitem", {
        name: "Accept the invite to People Band",
      })
    );
    await waitFor(() => expect(push).toHaveBeenCalledWith("/project/5"));
    expect(acceptReceivedInvite).toHaveBeenCalledWith(4);
  });

  it("refreshes once for a project the list does not have yet", () => {
    projectId = 9;
    const { rerender } = render(header());
    rerender(header());
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});
