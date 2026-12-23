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
});
