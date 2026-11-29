import { defineCommands, GLOBAL } from "@/components/commands/define";
import { toggleRailCollapsed } from "@/components/layout/rail-state";

export const SIDEBAR_COMMANDS = defineCommands(GLOBAL, [
  {
    id: "toggle-sidebar",
    label: "Toggle sidebar",
    group: "General",
    keys: ["mod+b"],
    run: (ctx) => ctx.toggleSidebar(),
  },
  {
    id: "toggle-rail",
    label: "Toggle details rail",
    group: "General",
    keys: ["mod+]"],
    run: () => toggleRailCollapsed(),
  },
]);
