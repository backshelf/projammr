import { useId, type JSX } from "react";
import { Button } from "@workspace/ui/components/button";

import { call } from "../bridge";
import type { Platform, Snapshot } from "../ipc";
import { platformMeta } from "../platform";
import { useCommand } from "../use-command";
import { shortenHome } from "./paths";
import { SettingRow } from "./setting-row";

/** Live settings tab: Remote Script installation state and macOS Screen Recording permissions. */
export function LiveTab({
  snapshot,
  platform,
}: {
  snapshot: Pick<Snapshot, "settings" | "script" | "permissions">;
  platform: Platform;
}): JSX.Element {
  const meta = platformMeta(platform);

  return (
    <>
      <ScriptSetting
        script={snapshot.script}
        home={snapshot.settings.home}
        platform={platform}
      />
      {meta.hasMacPermissions && (
        <PermissionsSetting
          screenRecording={snapshot.permissions.screenRecording}
        />
      )}
    </>
  );
}

/** What the script row says for each state of the script, and what its button is called. */
function scriptRow(
  script: Snapshot["script"],
  platform: Platform
): {
  facts: string;
  description: string;
  action: "Install" | "Reinstall";
} {
  const menu = platformMeta(platform).liveSettingsMenu;
  switch (script.state) {
    case "connected":
      return {
        facts: `Connected${script.live ? ` · Live ${script.live}` : ""}`,
        description: "Tells dit which set is open and what changes in it.",
        action: "Reinstall",
      };
    case "installed":
      return {
        facts: "Installed · Not connected",
        description: `Live's dit script isn't enabled. Enable it in ${menu} for live changes.`,
        action: "Reinstall",
      };
    case "not-installed":
      return {
        facts: "Not installed",
        description: `Install dit's script into Live's User Library, then enable it in ${menu}.`,
        action: "Install",
      };
    case "live-not-found":
      return {
        facts: "Live wasn't found.",
        description:
          "dit puts its script in Live's User Library, so Live has to be installed first.",
        action: "Install",
      };
  }
}

function ScriptSetting({
  script,
  home,
  platform,
}: {
  script: Snapshot["script"];
  home: string;
  platform: Platform;
}): JSX.Element {
  const id = useId();
  const { run, pending, error } = useCommand();
  const { facts, description, action } = scriptRow(script, platform);

  return (
    <SettingRow
      id={id}
      label="Live's dit script"
      description={description}
      facts={facts}
      control={
        <Button
          variant="outline"
          aria-label={`${action} Live's dit script`}
          disabled={pending}
          onClick={() => void run(() => call("install_script"))}
        >
          {action}
        </Button>
      }
      error={error}
    >
      {script.path !== null && (
        <p
          title={script.path}
          className="text-micro text-pretty [overflow-wrap:anywhere] text-ink-soft"
        >
          Installed at {shortenHome(script.path, home)}
        </p>
      )}
    </SettingRow>
  );
}

function PermissionsSetting({
  screenRecording,
}: {
  screenRecording: boolean;
}): JSX.Element {
  const id = useId();
  const { run, pending, error } = useCommand();

  return (
    <SettingRow
      id={id}
      label="Permissions"
      description={
        <>
          {!screenRecording && (
            <>
              {
                "dit reads Live's window title to know which set is open when the script is off. Allow Screen Recording in System Settings. "
              }
            </>
          )}
          macOS asks before dit reads a file in Desktop, Documents or Downloads;
          say yes so bounces there are found.
        </>
      }
      facts={`Screen Recording: ${screenRecording ? "Allowed" : "Not allowed"}`}
      error={error}
    >
      {!screenRecording && (
        <Button
          variant="outline"
          aria-label="Open System Settings"
          disabled={pending}
          className="self-start"
          onClick={() => void run(() => call("request_screen_recording"))}
        >
          Open System Settings
        </Button>
      )}
    </SettingRow>
  );
}
