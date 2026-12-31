import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type JSX,
} from "react";

import { applyAmbient, readStoredAmbient } from "./ambient";
import { call } from "./bridge";
import {
  CommitShortcutContext,
  useCommitShortcutSlot,
} from "./commit-shortcut";
import { ErrorLine } from "./error-line";
import { FocusTargetContext, useFocusController } from "./focus-target";
import type { Snapshot } from "./ipc";
import { usePanelKeys } from "./keymap";
import { Notices } from "./notices";
import {
  BackfillContext,
  PanelActionsContext,
  UpdateContext,
  type PanelActions,
  type SettingsTab,
} from "./panel-actions";
import { PlatformContext } from "./platform";
import { isRestoring, screenOf, type Nav, type Screen } from "./screen";
import { Adopt } from "./screens/adopt";
import { Adopting } from "./screens/adopting";
import { MachineName } from "./screens/machine-name";
import { MergeConflictScreen } from "./screens/merge-conflict";
import { Repos } from "./screens/repos";
import { Restore } from "./screens/restore";
import { SetScreen } from "./screens/set";
import { Settings } from "./screens/settings";
import { SignIn } from "./screens/sign-in";
import { SignOut } from "./screens/sign-out";
import { StatusLines } from "./set/status-lines";
import { pushLines } from "./set/status-model";
import { useCommand } from "./use-command";
import { usePanelHeight } from "./use-panel-height";
import { useSnapshot } from "./use-snapshot";

/** The panel: the app's snapshot, the one screen it and the person's navigation pick, and the panel's keys. */
export function Panel(): JSX.Element {
  const { snapshot, error } = useSnapshot();
  const [navState, setNavState] = useState<{ nav: Nav; returnNav: Nav }>({
    nav: "home",
    returnNav: "home",
  });
  const { nav } = navState;
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("general");
  const mainRef = useRef<HTMLElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  usePanelHeight(contentRef);
  const focusController = useFocusController();
  const commitShortcut = useCommitShortcutSlot();
  const [reported, setReported] = useState<string | null>(null);
  const retry = useCommand();

  const screen = snapshot ? screenOf(snapshot, nav) : null;
  const screenKind = screen?.kind ?? null;
  const prevScreenKindRef = useRef<Screen["kind"] | null>(null);

  useEffect(() => {
    applyAmbient(readStoredAmbient());
  }, []);

  useEffect(() => {
    const prev = prevScreenKindRef.current;
    prevScreenKindRef.current = screenKind;
    if (prev !== null && screenKind !== null && prev !== screenKind) {
      focusController.focusCurrent(mainRef.current);
    }
  }, [screenKind, focusController]);

  const go = useCallback(
    (to: Nav, tab?: SettingsTab) => {
      setNavState((current) => ({
        nav: to,
        returnNav:
          to === "sign-out"
            ? current.nav === "sign-out"
              ? current.returnNav
              : current.nav
            : "home",
      }));
      if (to === "settings") setSettingsTab(tab ?? "general");
      setReported(null);
      retry.clear();
    },
    [retry]
  );
  const back = useCallback(() => {
    setNavState((current) => ({
      nav: current.nav === "sign-out" ? current.returnNav : "home",
      returnNav: "home",
    }));
    setReported(null);
    retry.clear();
  }, [retry]);
  const actions = useMemo<PanelActions>(
    () => ({
      nav,
      screen: screen?.kind,
      settingsTab,
      go,
      back,
      report: setReported,
    }),
    [nav, screen?.kind, settingsTab, go, back]
  );

  usePanelKeys({
    commit: commitShortcut.run,
    back: () => {
      if (screen?.kind === "restore") {
        // Esc is Cancel on the restore screen, until a restore is running: that one cannot be stopped, so the
        // panel only gets out of the way and the screen is there when it opens again.
        if (snapshot && isRestoring(snapshot.restore)) {
          void call("hide_panel");
        } else {
          void call("cancel_restore");
        }
        return;
      }
      if (nav !== "home" && screen?.kind === nav) {
        back();
      } else {
        void call("hide_panel");
      }
    },
    settings: () => {
      if (
        snapshot?.auth.state === "signed-in" &&
        screen?.kind !== "machine-name" &&
        screen?.kind !== "restore"
      ) {
        go("settings");
      }
    },
  });

  const syncLines = useMemo(
    () =>
      snapshot && snapshot.auth.state === "signed-in"
        ? pushLines(snapshot, screen?.kind === "set")
        : [],
    [snapshot, screen?.kind]
  );

  const retryAction = useMemo(
    () => ({
      label: "Retry push",
      pendingLabel: "Retrying\u2026",
      pending: retry.pending,
      onClick: () => {
        setReported(null);
        void retry.run(() => call("retry_push"));
      },
    }),
    [retry]
  );

  const shownError = reported ?? retry.error;
  const hasBanner =
    (screen?.kind !== "machine-name" && (snapshot?.notices.length ?? 0) > 0) ||
    syncLines.length > 0 ||
    shownError !== null;

  return (
    <FocusTargetContext value={focusController.claim}>
      <CommitShortcutContext value={commitShortcut.claim}>
        <PanelActionsContext value={actions}>
          <main
            ref={mainRef}
            tabIndex={-1}
            className="h-screen w-full max-w-[400px] overflow-y-auto overscroll-y-contain outline-none"
          >
            <div ref={contentRef} className="flex min-h-56 flex-col gap-4 p-4">
              {snapshot && screen ? (
                <PlatformContext value={snapshot.host.platform}>
                  {screen.kind !== "machine-name" && (
                    <Notices notices={snapshot.notices} />
                  )}
                  <StatusLines lines={syncLines} action={retryAction} />
                  <ErrorLine error={shownError} />
                  <UpdateContext value={snapshot.update}>
                    <BackfillContext value={snapshot.backfill}>
                      <ScreenView
                        snapshot={snapshot}
                        screen={screen}
                        flushTop={!hasBanner}
                        settingsTab={settingsTab}
                      />
                    </BackfillContext>
                  </UpdateContext>
                </PlatformContext>
              ) : (
                <p className="text-small text-ink-soft">
                  {error ?? "Waiting for the app…"}
                </p>
              )}
            </div>
          </main>
        </PanelActionsContext>
      </CommitShortcutContext>
    </FocusTargetContext>
  );
}

function ScreenView({
  snapshot,
  screen,
  flushTop,
  settingsTab,
}: {
  snapshot: Snapshot;
  screen: Screen;
  flushTop: boolean;
  settingsTab: SettingsTab;
}): JSX.Element {
  switch (screen.kind) {
    case "sign-in":
      return <SignIn auth={snapshot.auth} platform={snapshot.host.platform} />;
    case "sign-out":
      return (
        <SignOut
          auth={snapshot.auth}
          push={snapshot.push}
          blocking={
            snapshot.machine.refused !== null ||
            snapshot.pendingRestore !== null ||
            snapshot.merge !== null
          }
        />
      );
    case "machine-name":
      return (
        <MachineName
          refused={screen.refused}
          current={snapshot.settings.machineName}
        />
      );
    case "adopt":
      return (
        <Adopt
          key={screen.offer.folder}
          offer={screen.offer}
          connection={snapshot.connection}
          home={snapshot.settings.home}
        />
      );
    case "adopting":
      return (
        <Adopting key={screen.adopting.folder} adopting={screen.adopting} />
      );
    case "restore":
      return (
        <Restore
          key={screen.pending.commitId}
          pending={screen.pending}
          restore={snapshot.restore}
          home={snapshot.settings.home}
        />
      );
    case "merge":
      return (
        <MergeConflictScreen
          key={`${screen.merge.repo}:${screen.merge.mode}:${screen.merge.step?.current ?? 0}`}
          merge={screen.merge}
        />
      );
    case "set":
      return (
        <SetScreen snapshot={snapshot} open={screen.open} flushTop={flushTop} />
      );
    case "repos":
      return (
        <Repos
          repos={snapshot.repos}
          renders={snapshot.renders}
          renameProposals={snapshot.renameProposals}
          connection={snapshot.connection}
          flushTop={flushTop}
        />
      );
    case "settings":
      return (
        <Settings
          snapshot={snapshot}
          initialTab={settingsTab}
          flushTop={flushTop}
        />
      );
  }
}
