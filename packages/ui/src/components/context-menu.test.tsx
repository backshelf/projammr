import { ContextMenu as ContextMenuPrimitive } from "@base-ui/react/context-menu";
import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import {
  OVERLAY_COLLISION_PADDING,
  OVERLAY_MAX_HEIGHT,
  OVERLAY_MAX_WIDTH,
} from "@workspace/ui/lib/overlay";
import { afterEach, describe, expect, it, mock, spyOn } from "bun:test";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "./context-menu";
import { ModalScopeProvider } from "../lib/modal-scope";
import { MotionProvider } from "./motion-provider";

afterEach(cleanup);

describe("ContextMenu", () => {
  it("shares menu popup surface, coarse touch target sizing, label styling, and destructive red styling", () => {
    const onSelect = mock<(event: Event) => void>();
    render(
      <ContextMenu defaultOpen>
        <ContextMenuTrigger>Row</ContextMenuTrigger>
        <ContextMenuContent>
          <ContextMenuLabel>Actions</ContextMenuLabel>
          <ContextMenuItem variant="destructive" onSelect={onSelect}>
            Delete
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>,
      { wrapper: MotionProvider }
    );

    const trigger = document.querySelector<HTMLElement>(
      '[data-slot="context-menu-trigger"]'
    )!;
    const triggerClasses = trigger.className.split(/\s+/);
    expect(triggerClasses).not.toContain("select-none");
    expect(triggerClasses).toContain("coarse:select-none");

    const popup = document.querySelector<HTMLElement>(
      '[data-slot="context-menu-content"]'
    )!;
    expect(popup.className).toContain("border-rule-strong");
    expect(popup.className).not.toContain(
      "**:data-[variant=destructive]:text-accent-foreground!"
    );

    const item = screen.getByRole("menuitem", { name: "Delete" });
    expect(item.className).toContain("coarse:min-h-11");
    expect(item.className).toContain(
      "data-[variant=destructive]:text-destructive"
    );
    fireEvent.click(item);
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it("clamps content and sub-content bounds, defaults collisionPadding to 8, and sizes sub-triggers for coarse pointers", () => {
    const contentPosSpy = spyOn(
      ContextMenuPrimitive.Positioner as unknown as {
        render: (
          props: { collisionPadding?: unknown },
          ref: unknown
        ) => unknown;
      },
      "render"
    );
    const subPosSpy = spyOn(
      MenuPrimitive.Positioner as unknown as {
        render: (
          props: { collisionPadding?: unknown },
          ref: unknown
        ) => unknown;
      },
      "render"
    );
    try {
      render(
        <ContextMenu open>
          <ContextMenuTrigger>Row</ContextMenuTrigger>
          <ContextMenuContent>
            <ContextMenuItem>Rename</ContextMenuItem>
            <ContextMenuSub open>
              <ContextMenuSubTrigger>Move to</ContextMenuSubTrigger>
              <ContextMenuSubContent>
                <ContextMenuItem>Archive</ContextMenuItem>
              </ContextMenuSubContent>
            </ContextMenuSub>
          </ContextMenuContent>
        </ContextMenu>,
        { wrapper: MotionProvider }
      );

      const content = document.body.querySelector<HTMLElement>(
        '[data-slot="context-menu-content"]'
      )!;
      const subTrigger = document.body.querySelector<HTMLElement>(
        '[data-slot="context-menu-sub-trigger"]'
      )!;
      const subContent = document.body.querySelector<HTMLElement>(
        '[data-slot="context-menu-sub-content"]'
      )!;

      expect(content.className).toContain(OVERLAY_MAX_WIDTH);
      expect(content.className).toContain(OVERLAY_MAX_HEIGHT);
      expect(content.className).toContain("overflow-y-auto");
      expect(contentPosSpy.mock.calls[0]?.[0]?.collisionPadding).toBe(
        OVERLAY_COLLISION_PADDING
      );

      expect(subTrigger.className).toContain("min-h-7");
      expect(subTrigger.className).toContain("coarse:min-h-11");

      expect(subContent.className).toContain(OVERLAY_MAX_WIDTH);
      expect(subContent.className).toContain(OVERLAY_MAX_HEIGHT);
      expect(subContent.className).toContain("overflow-y-auto");
      expect(subPosSpy.mock.calls[0]?.[0]?.collisionPadding).toBe(
        OVERLAY_COLLISION_PADDING
      );
    } finally {
      contentPosSpy.mockRestore();
      subPosSpy.mockRestore();
    }
  });

  it("pushes modal scope while open, releases on close and unmount, and respects modalScope={false}", () => {
    const release = mock();
    const push = mock(() => release);

    const renderMenu = (open: boolean, modalScope?: boolean) => (
      <MotionProvider>
        <ModalScopeProvider push={push}>
          <ContextMenu open={open}>
            <ContextMenuTrigger>Row</ContextMenuTrigger>
            <ContextMenuContent modalScope={modalScope}>
              <ContextMenuItem>Delete</ContextMenuItem>
            </ContextMenuContent>
          </ContextMenu>
        </ModalScopeProvider>
      </MotionProvider>
    );

    const { rerender, unmount } = render(renderMenu(false));
    expect(push).not.toHaveBeenCalled();

    rerender(renderMenu(true));
    expect(push).toHaveBeenCalledTimes(1);

    rerender(renderMenu(false));
    expect(release).toHaveBeenCalledTimes(1);

    rerender(renderMenu(true, false));
    expect(push).toHaveBeenCalledTimes(1);

    rerender(renderMenu(true));
    expect(push).toHaveBeenCalledTimes(2);
    unmount();
    expect(release).toHaveBeenCalledTimes(2);
  });
});
