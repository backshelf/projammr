import { createContext, use } from "react";

import type { BackfillStanding, UpdateState } from "./ipc";
import type { Nav, Screen } from "./screen";

export type SettingsTab = "general" | "bounces" | "live" | "ai";

export const BackfillContext = createContext<BackfillStanding | null>(null);

export function useBackfillStanding(): BackfillStanding | null {
  return use(BackfillContext);
}

const NO_UPDATE: UpdateState = { state: "none" };
export const UpdateContext = createContext<UpdateState>(NO_UPDATE);

export function useUpdateState(): UpdateState {
  return use(UpdateContext);
}

/** Where the person has navigated and how they move between the panel's screens: the panel's own state, never the app's. */
export type PanelActions = {
  nav: Nav;
  screen?: Screen["kind"];
  settingsTab?: SettingsTab;
  go: (to: Nav, settingsTab?: SettingsTab) => void;
  /** Out of a sub screen to the one the app's state names; a no-op at home. */
  back: () => void;
  /** Shows a line at the top of the panel for a command the menu ran and the app refused; null takes it away. */
  report: (line: string | null) => void;
};

export const PanelActionsContext = createContext<PanelActions | null>(null);

export function usePanelActions(): PanelActions {
  const actions = use(PanelActionsContext);
  if (!actions) throw new Error("PanelActionsContext is missing.");
  return actions;
}

export function useOptionalPanelActions(): PanelActions | null {
  return use(PanelActionsContext);
}
