import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import type { ComponentProps, ReactNode } from "react";

mock.module("server-only", () => ({}));

// Keep async shell reads pending so the Suspense boundaries stay on their
// fallback during the test.
const never = <T,>() => new Promise<T>(() => {});

mock.module("@/lib/session", () => ({
  getCachedSession: () => never(),
  sessionUser: () => null,
}));
mock.module("@/lib/server-data", () => ({
  cachedShellData: () => never(),
}));
mock.module("@/lib/received-invites", () => ({
  cachedReceivedInvites: () => never(),
}));
mock.module("@/components/music-player/MusicPlayer", () => ({
  MusicPlayer: () => null,
}));
mock.module("@/components/navigation/AppLink", () => ({
  AppLink: ({ children, ...props }: ComponentProps<"a">) => (
    <a {...props}>{children}</a>
  ),
}));
mock.module("@/components/sidebar/ResponsiveSidebar", () => ({
  ResponsiveSidebar: ({ children }: { children: ReactNode }) => (
    <aside>{children}</aside>
  ),
}));
mock.module("@/components/sidebar/AppSidebarHeader", () => ({
  default: () => null,
}));
const renderIds: string[] = [];
mock.module("@/components/sidebar/SidebarDataProvider", () => ({
  SidebarDataProvider: ({
    renderId,
    children,
  }: {
    renderId: string;
    children: ReactNode;
  }) => {
    renderIds.push(renderId);
    return children;
  },
}));
mock.module("@/components/sidebar/AppSidebarGroup", () => ({
  AppSidebarGroup: () => null,
}));
mock.module("@/components/sidebar/SignOutDropdownMenuItem", () => ({
  default: () => null,
}));

const { SidebarProvider } = await import("@workspace/ui/components/sidebar");
const { TooltipProvider } = await import("@workspace/ui/components/tooltip");
const { AppSidebar } = await import("./AppSidebar");

afterEach(cleanup);

describe("AppSidebar", () => {
  it("hands the sidebar lists a new renderId on every render, so a route refresh reloads them", async () => {
    const shell = () => (
      <TooltipProvider>
        <SidebarProvider>
          <AppSidebar />
        </SidebarProvider>
      </TooltipProvider>
    );
    let rerender!: ReturnType<typeof render>["rerender"];
    await act(async () => {
      ({ rerender } = render(shell()));
    });
    const first = renderIds.at(-1);
    await act(async () => rerender(shell()));

    expect(first).toBeTruthy();
    expect(renderIds.at(-1)).not.toBe(first);
  });

  it("renders a neutral skeleton placeholder instead of 'Sign in' while SidebarAccount is suspended", async () => {
    let container!: HTMLElement;
    await act(async () => {
      ({ container } = render(
        <TooltipProvider>
          <SidebarProvider>
            <AppSidebar />
          </SidebarProvider>
        </TooltipProvider>
      ));
    });

    expect(screen.queryByText("Sign in")).toBeNull();
    expect(screen.queryByRole("link", { name: /sign in/i })).toBeNull();
    const fallback = container.querySelector(
      '[data-slot="sidebar-account-fallback"]'
    );
    expect(fallback).not.toBeNull();
    expect(fallback?.getAttribute("aria-hidden")).toBe("true");
  });

  it("renders a height-matched SidebarProjectsFallback while SidebarProjects is suspended", async () => {
    let container!: HTMLElement;
    await act(async () => {
      ({ container } = render(
        <TooltipProvider>
          <SidebarProvider>
            <AppSidebar />
          </SidebarProvider>
        </TooltipProvider>
      ));
    });

    const fallback = container.querySelector(
      '[data-slot="sidebar-projects-fallback"]'
    );
    expect(fallback).not.toBeNull();
    expect(fallback?.getAttribute("aria-hidden")).toBe("true");
    expect(
      fallback?.querySelectorAll('[data-slot="sidebar-menu-item"]').length
    ).toBe(3);
    expect(
      fallback?.querySelectorAll("a, button, input, select, textarea").length
    ).toBe(0);
  });

  it("renders a single-row SidebarProjectsFallback when no current project is selected", async () => {
    let container!: HTMLElement;
    await act(async () => {
      ({ container } = render(
        <TooltipProvider>
          <SidebarProvider>
            <AppSidebar hasCurrentProject={false} />
          </SidebarProvider>
        </TooltipProvider>
      ));
    });

    const fallback = container.querySelector(
      '[data-slot="sidebar-projects-fallback"]'
    );
    expect(fallback).not.toBeNull();
    expect(
      fallback?.querySelectorAll('[data-slot="sidebar-menu-item"]').length
    ).toBe(1);
  });
});
