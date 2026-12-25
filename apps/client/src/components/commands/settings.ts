import { defineCommands, GLOBAL } from "@/components/commands/define";
import { signOut } from "@/lib/sign-out";
import { ArrowRight, Sun } from "@backshelf/icons";

/** The viewer's own preferences and session. */
export const SETTINGS_COMMANDS = defineCommands(GLOBAL, [
  {
    id: "toggle-theme",
    label: "Toggle theme",
    group: "General",
    keys: ["d"],
    run: (ctx) => ctx.setTheme(ctx.resolvedTheme === "dark" ? "light" : "dark"),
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
