import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MotionProvider } from "./motion-provider";
import {
  Sidebar,
  SidebarGroupAction,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSkeleton,
  SidebarProvider,
  SidebarTrigger,
} from "./sidebar";
import { TooltipProvider } from "./tooltip";

afterEach(cleanup);

describe("SidebarTrigger", () => {
  it("uses a caller's aria-label without injecting conflicting sr-only Toggle Sidebar text", () => {
    render(
      <SidebarProvider>
        <SidebarTrigger aria-label="Hide sidebar" />
      </SidebarProvider>
    );

    const button = screen.getByRole("button", { name: "Hide sidebar" });
    expect(button.textContent).toBe("");
    expect(screen.queryByText("Toggle Sidebar")).toBeNull();
  });

  it("falls back to Toggle Sidebar when no aria-label is supplied", () => {
    render(
      <SidebarProvider>
        <SidebarTrigger />
      </SidebarProvider>
    );

    expect(screen.getByRole("button", { name: "Toggle Sidebar" })).toBeTruthy();
  });

  it("avoids nested buttons when SidebarMenuButton carries a tooltip and renders deterministic SidebarMenuSkeleton widths", () => {
    const { container } = render(
      <MotionProvider>
        <TooltipProvider>
          <SidebarProvider defaultOpen={false}>
            <Sidebar>
              <SidebarMenu>
                <SidebarMenuItem>
                  <SidebarMenuButton tooltip="Projects">
                    Projects
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </SidebarMenu>
            </Sidebar>
          </SidebarProvider>
        </TooltipProvider>
      </MotionProvider>
    );

    expect(container.querySelector("button button")).toBeNull();
    expect(screen.getByRole("button", { name: "Projects" })).toBeTruthy();

    const ssrA = renderToStaticMarkup(<SidebarMenuSkeleton showIcon />);
    const ssrB = renderToStaticMarkup(<SidebarMenuSkeleton showIcon />);
    expect(ssrA).toBe(ssrB);
  });

  it("keeps fine-pointer and coarse-pointer hit halos active on SidebarGroupAction and SidebarMenuAction", () => {
    render(
      <>
        <SidebarGroupAction aria-label="Add group">+</SidebarGroupAction>
        <SidebarMenuAction aria-label="More actions">…</SidebarMenuAction>
      </>
    );

    for (const name of ["Add group", "More actions"]) {
      const action = screen.getByRole("button", { name });
      expect(action.className).not.toContain("md:after:hidden");
      expect(action.className).toContain("after:-inset-0.5");
      expect(action.className).toContain("coarse:after:-inset-2");
    }
  });

  it("snaps desktop sidebar-gap width while keeping compositor translate-x motion on sidebar-container", () => {
    const { container } = render(
      <MotionProvider>
        <TooltipProvider>
          <SidebarProvider defaultOpen>
            <Sidebar>
              <div>Navigation</div>
            </Sidebar>
          </SidebarProvider>
        </TooltipProvider>
      </MotionProvider>
    );

    const gap = container.querySelector('[data-slot="sidebar-gap"]');
    const panel = container.querySelector('[data-slot="sidebar-container"]');

    expect(gap).not.toBeNull();
    expect(gap?.className).not.toContain("motion-settle");
    expect(gap?.className).not.toContain("transition-[width]");

    expect(panel).not.toBeNull();
    expect(panel?.className).toContain("motion-move");
    expect(panel?.className).toContain("duration-(--dur-settle)");
    expect(panel?.className).toContain("-translate-x-full");
  });
});

describe('Sidebar mobile="hidden"', () => {
  const originalMatchMedia = window.matchMedia;
  const originalInnerWidth = window.innerWidth;

  afterEach(() => {
    window.matchMedia = originalMatchMedia;
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: originalInnerWidth,
    });
  });

  function mockViewport(initialWidth: number) {
    let width = initialWidth;
    const listeners = new Set<() => void>();
    const setWidth = (next: number) => {
      width = next;
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: next,
      });
      for (const listener of listeners) listener();
    };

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
      addEventListener: (_event: string, cb: () => void) => {
        listeners.add(cb);
      },
      removeEventListener: (_event: string, cb: () => void) => {
        listeners.delete(cb);
      },
      dispatchEvent: () => true,
    })) as unknown as typeof window.matchMedia;

    return { setWidth };
  }

  it("unmounts children below 768px while keeping the desktop gap container, and remounts above 768px", () => {
    const viewport = mockViewport(390);
    const { container } = render(
      <SidebarProvider>
        <Sidebar collapsible="offcanvas" mobile="hidden">
          <div data-testid="sidebar-child">Desktop sidebar content</div>
        </Sidebar>
      </SidebarProvider>
    );

    expect(screen.queryByTestId("sidebar-child")).toBeNull();
    expect(container.querySelector('[data-slot="sidebar-gap"]')).not.toBeNull();
    expect(
      container.querySelector('[data-slot="sidebar-container"]')
    ).toBeNull();

    act(() => {
      viewport.setWidth(1280);
    });

    expect(screen.getByTestId("sidebar-child")).toBeTruthy();
    expect(
      container.querySelector('[data-slot="sidebar-container"]')
    ).not.toBeNull();

    act(() => {
      viewport.setWidth(600);
    });

    expect(screen.queryByTestId("sidebar-child")).toBeNull();
    expect(container.querySelector('[data-slot="sidebar-gap"]')).not.toBeNull();
  });
});
