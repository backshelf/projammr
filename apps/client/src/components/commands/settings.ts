import { defineCommands, GLOBAL } from "@/components/commands/define";
import { Sun } from "@backshelf/icons";

/** The viewer's own preferences. */
export const SETTINGS_COMMANDS = defineCommands(GLOBAL, [
  {
    id: "toggle-theme",
    label: "Toggle theme",
    group: "General",
    keys: ["d"],
    run: (ctx) => ctx.setTheme(ctx.resolvedTheme === "dark" ? "light" : "dark"),
    palette: { icon: Sun },
  },
]);
