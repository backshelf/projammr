import { cleanup, render, screen } from "@testing-library/react";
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
