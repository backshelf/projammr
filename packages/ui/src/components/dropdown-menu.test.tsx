import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import * as React from "react";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "./dropdown-menu";
import { MotionProvider } from "./motion-provider";

afterEach(cleanup);

describe("DropdownMenu", () => {
  it("renders menu and submenu items, fires onClick/onSelect, and closes on select", async () => {
    const onClick = mock<(event: unknown) => void>();
    const onSelect = mock<(event: unknown) => void>();
    render(
      <DropdownMenu defaultOpen>
        <DropdownMenuTrigger>Open</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem onClick={onClick} onSelect={onSelect}>
            Delete
          </DropdownMenuItem>
          <DropdownMenuSub open>
            <DropdownMenuSubTrigger>More</DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <DropdownMenuItem>Nested</DropdownMenuItem>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        </DropdownMenuContent>
      </DropdownMenu>,
      { wrapper: MotionProvider }
    );

    expect(screen.getByText("Nested")).toBeTruthy();
    fireEvent.click(screen.getByText("Delete"));
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  });

  it("stays open when onSelect calls preventDefault", () => {
    render(
      <DropdownMenu open>
        <DropdownMenuTrigger>Open</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem onSelect={(event) => event.preventDefault()}>
            Repeat: off
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>,
      { wrapper: MotionProvider }
    );

    fireEvent.click(screen.getByText("Repeat: off"));
    expect(screen.getByRole("menu")).toBeTruthy();
  });

  it("toggles aria-checked on DropdownMenuCheckboxItem", () => {
    function Controlled() {
      const [checked, setChecked] = React.useState(false);
      return (
        <DropdownMenu open>
          <DropdownMenuTrigger>Open</DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuCheckboxItem
              checked={checked}
              onCheckedChange={setChecked}
            >
              Lyrics mode
            </DropdownMenuCheckboxItem>
          </DropdownMenuContent>
        </DropdownMenu>
      );
    }
    render(<Controlled />, { wrapper: MotionProvider });

    const item = screen
      .getByText("Lyrics mode")
      .closest('[role="menuitemcheckbox"]')!;
    expect(item.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(item);
    expect(item.getAttribute("aria-checked")).toBe("true");
  });

  it("does not strip destructive red text/icon styling via !important popup overrides", () => {
    render(
      <DropdownMenu open>
        <DropdownMenuTrigger>Open</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem variant="destructive">
            Delete project
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>,
      { wrapper: MotionProvider }
    );

    const content = document.body.querySelector(
      '[data-slot="dropdown-menu-content"]'
    )!;
    const item = screen
      .getByText("Delete project")
      .closest('[role="menuitem"]')!;
    expect(content.className).not.toContain(
      "data-[variant=destructive]:text-accent-foreground!"
    );
    expect(content.className).not.toContain(
      "data-[variant=destructive]:**:text-accent-foreground!"
    );
    expect(content.className).not.toContain(
      "data-[variant=destructive]:focus:bg-foreground/10!"
    );
    expect(item.getAttribute("data-variant")).toBe("destructive");
    expect(item.className).toContain(
      "data-[variant=destructive]:text-destructive"
    );
    expect(item.className).toContain(
      "data-[variant=destructive]:*:[svg]:text-destructive"
    );
  });

  it("clamps DropdownMenuContent and DropdownMenuSubContent width to calc(100vw - 1rem) with vertical scrolling", () => {
    render(
      <DropdownMenu open>
        <DropdownMenuTrigger>Open</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem>Action</DropdownMenuItem>
          <DropdownMenuSub open>
            <DropdownMenuSubTrigger>More</DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <DropdownMenuItem>Nested action</DropdownMenuItem>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        </DropdownMenuContent>
      </DropdownMenu>,
      { wrapper: MotionProvider }
    );

    const menuContent = document.body.querySelector<HTMLElement>(
      '[data-slot="dropdown-menu-content"]'
    )!;
    const subContent = document.body.querySelector<HTMLElement>(
      '[data-slot="dropdown-menu-sub-content"]'
    )!;

    expect(menuContent.className).toContain("max-w-[calc(100vw-1rem)]");
    expect(menuContent.className).toContain("max-h-(--available-height)");
    expect(menuContent.className).toContain("overflow-y-auto");

    expect(subContent.className).toContain("max-w-[calc(100vw-1rem)]");
    expect(subContent.className).toContain("max-h-(--available-height)");
    expect(subContent.className).toContain("overflow-y-auto");
  });
});
