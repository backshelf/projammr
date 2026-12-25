import {
  defineCommands,
  defineScope,
  GLOBAL,
} from "@/components/commands/define";
import { runsInstalled } from "@/lib/install";
import {
  Download,
  ExternalLink,
  Keyboard as KeyboardIcon,
} from "@backshelf/icons";
import { DOCS } from "@workspace/ui/lib/site";

/**
 * Pushed modal, above the dialog's scope, while the command palette is open,
 * so `mod+k` closes it while background global shortcuts stay silenced.
 */
export const PALETTE_SCOPE = defineScope("palette");

/**
 * Pushed modal, above any dialog's scope, while the shortcuts overlay is open,
 * so the `?` that opened it closes it again.
 */
export const SHORTCUTS_SCOPE = defineScope("shortcuts");

export const KEYBOARD_SHORTCUTS_COMMAND_ID = "keyboard-shortcuts";

export const INSTALL_COMMAND_ID = "install-app";

/** The palette's own keys and the shortcuts overlay's. */
export const PALETTE_COMMANDS = [
  ...defineCommands(
    GLOBAL,
    [
      {
        id: "command-palette",
        label: "Command palette",
        group: "General",
        keys: ["mod+k"],
        allowInInput: true,
        run: ({ palette }) => palette.setOpen(!palette.open),
      },
    ],
    { alsoIn: [PALETTE_SCOPE] }
  ),
  ...defineCommands(GLOBAL, [
    {
      id: "search",
      label: "Search",
      group: "General",
      keys: ["/"],
      run: ({ palette }) => palette.setOpen(true),
    },
    {
      id: KEYBOARD_SHORTCUTS_COMMAND_ID,
      label: "Keyboard shortcuts",
      group: "Help",
      keys: ["?"],
      // A touchscreen has no keyboard to list.
      when: (ctx) => !ctx.coarsePointer,
      run: (ctx) => ctx.setShortcutsOpen((open) => !open),
      palette: { icon: KeyboardIcon },
    },
    {
      id: INSTALL_COMMAND_ID,
      label: "Install on this device",
      group: "Help",
      when: (ctx) => ctx.coarsePointer && !runsInstalled(),
      run: (ctx) => ctx.setInstallOpen(true),
      palette: {
        icon: Download,
        hidden: true,
        keywords: "add to home screen app phone pwa",
      },
    },
    {
      id: "help-and-docs",
      label: "Help and docs",
      group: "Help",
      run: () => {
        window.open(DOCS.guide, "_blank", "noopener,noreferrer");
      },
      palette: { icon: ExternalLink, keywords: "guide documentation manual" },
    },
  ]),
  ...defineCommands(SHORTCUTS_SCOPE, [
    {
      id: "close-keyboard-shortcuts",
      label: "Close keyboard shortcuts",
      group: "Help",
      keys: ["?"],
      run: (ctx) => ctx.setShortcutsOpen(false),
    },
  ]),
];
