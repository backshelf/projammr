import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuTrigger,
} from "./context-menu";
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
});
