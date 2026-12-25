import { AccountHelpItems } from "@/components/sidebar/AccountHelpItems";
import { PALETTE_COMMANDS } from "@/components/commands/palette";
import { CommandRegistry } from "@/components/commands/provider";
import type { ActionContext } from "@/components/commands/types";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@workspace/ui/components/dropdown-menu";
import { MotionProvider } from "@workspace/ui/components/motion-provider";
import { DOCS } from "@workspace/ui/lib/site";
import { afterEach, describe, expect, it, mock } from "bun:test";

afterEach(cleanup);

function renderMenu(coarsePointer: boolean) {
  const setShortcutsOpen = mock();
  render(
    <CommandRegistry
      commands={PALETTE_COMMANDS}
      context={{ coarsePointer, setShortcutsOpen } as unknown as ActionContext}
    >
      <DropdownMenu defaultOpen>
        <DropdownMenuTrigger>Account</DropdownMenuTrigger>
        <DropdownMenuContent>
          <AccountHelpItems />
        </DropdownMenuContent>
      </DropdownMenu>
    </CommandRegistry>,
    { wrapper: MotionProvider }
  );
  return setShortcutsOpen;
}

describe("AccountHelpItems", () => {
  it("opens the shortcuts list and links to the docs in a new tab", async () => {
    const setShortcutsOpen = renderMenu(false);

    const docs = await screen.findByRole("menuitem", { name: /Help and docs/ });
    expect(docs.getAttribute("href")).toBe(DOCS.guide);
    expect(docs.getAttribute("target")).toBe("_blank");

    fireEvent.click(
      screen.getByRole("menuitem", { name: /Keyboard shortcuts/ })
    );
    expect(setShortcutsOpen).toHaveBeenCalledTimes(1);
  });

  it("leaves the shortcuts out on a touchscreen, which has no keys to list", async () => {
    renderMenu(true);
    await screen.findByRole("menuitem", { name: /Help and docs/ });
    expect(
      screen.queryByRole("menuitem", { name: /Keyboard shortcuts/ })
    ).toBeNull();
  });
});
