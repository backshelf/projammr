import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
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
