"use client";

import { KEYBOARD_SHORTCUTS_COMMAND_ID } from "@/components/commands/palette";
import { useCommands, useRunCommand } from "@/components/commands/provider";
import { comboLabel } from "@/components/hotkeys/combo-format";
import {
  DropdownMenuItem,
  DropdownMenuShortcut,
} from "@workspace/ui/components/dropdown-menu";
import { useIsApplePlatform } from "@workspace/ui/hooks/use-apple-platform";
import { DOCS } from "@workspace/ui/lib/site";

/** The account menu's way to the shortcuts list, where there is a keyboard, and to the docs. */
export function AccountHelpItems() {
  const shortcuts = useCommands().find(
    ({ id }) => id === KEYBOARD_SHORTCUTS_COMMAND_ID
  );
  const run = useRunCommand();
  const apple = useIsApplePlatform();
  const key = shortcuts?.keys[0];

  return (
    <>
      {shortcuts?.available && (
        <DropdownMenuItem onClick={() => run(shortcuts.id)}>
          {shortcuts.label}
          {key && (
            <DropdownMenuShortcut>
              {comboLabel(key, apple)}
            </DropdownMenuShortcut>
          )}
        </DropdownMenuItem>
      )}
      <DropdownMenuItem asChild>
        <a href={DOCS.guide} target="_blank" rel="noreferrer">
          Help and docs
          <span className="sr-only"> (opens in a new tab)</span>
        </a>
      </DropdownMenuItem>
    </>
  );
}
