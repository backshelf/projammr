import { useMemo, useState, type ReactElement } from "react";
import { MotionProvider } from "@workspace/ui/components/motion-provider";

import {
  CommitShortcutProvider,
  useCommitShortcutSlot,
} from "./commit-shortcut";
import { ErrorLine } from "./error-line";
import { FocusTargetProvider, useFocusController } from "./focus-target";
import type { Platform } from "./ipc";
import {
  PanelActionsProvider,
  type PanelActions,
  type SettingsTab,
} from "./panel-actions";
import { usePanelKeys } from "./keymap";
import { PlatformProvider } from "./platform";
import type { Nav } from "./screen";

/**
 * The panel's navigation and its `mod+Enter`, as the panel holds them, for a screen rendered on its own: a key pressed
 * in the screen reaches the same keymap the panel installs.
 */
export function Chrome({
  nav: start,
  platform = "macos",
  children,
}: {
  nav: Nav;
  platform?: Platform;
  children: ReactElement;
}): ReactElement {
  const [nav, setNav] = useState<Nav>(start);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("general");
  const [reported, setReported] = useState<string | null>(null);
  const { claim: focusTarget } = useFocusController();
  const commitShortcut = useCommitShortcutSlot();
  usePanelKeys({ commit: commitShortcut.run });
  const actions = useMemo<PanelActions>(
    () => ({
      nav,
      screen: nav === "home" ? undefined : nav,
      settingsTab,
      go: (to, tab) => {
        setNav(to);
        if (tab !== undefined) setSettingsTab(tab);
      },
      back: () => setNav("home"),
      report: setReported,
    }),
    [nav, settingsTab]
  );
  return (
    <MotionProvider>
      <PlatformProvider value={platform}>
        <FocusTargetProvider value={focusTarget}>
          <CommitShortcutProvider value={commitShortcut.claim}>
            <PanelActionsProvider value={actions}>
              <ErrorLine error={reported} />
              {children}
            </PanelActionsProvider>
          </CommitShortcutProvider>
        </FocusTargetProvider>
      </PlatformProvider>
    </MotionProvider>
  );
}
