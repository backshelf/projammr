import { defineCommands, GLOBAL } from "@/components/commands/define";
import { toastActionResult } from "@/lib/action-toast";
import { signOut } from "@/lib/sign-out";
import { ArrowRight, Sun } from "@backshelf/icons";

/** The viewer's own preferences and session. */
export const SETTINGS_COMMANDS = defineCommands(GLOBAL, [
  {
    id: "toggle-theme",
    label: "Toggle theme",
    group: "General",
    // No key by default: a bare letter flipped the whole app for anyone who
    // started typing before a field had focus.
    run: (ctx) => {
      const previous = ctx.theme;
      const next = ctx.resolvedTheme === "dark" ? "light" : "dark";
      ctx.setTheme(next);
      toastActionResult(
        {
          ok: true,
          message: `Switched to the ${next} theme`,
          undo: () => {
            ctx.setTheme(previous);
            return Promise.resolve({ ok: true, message: "Theme restored" });
          },
        },
        ctx.undoWindowMs
      );
    },
    palette: { icon: Sun },
  },
  {
    id: "sign-out",
    label: "Sign out",
    group: "General",
    run: () => signOut(),
    palette: { icon: ArrowRight, keywords: "log out logout" },
  },
]);
