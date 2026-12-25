import { useEffect, useId, useRef, useState, type JSX } from "react";
import { ArrowUpRight } from "@backshelf/icons";
import { Button } from "@workspace/ui/components/button";
import { Switch } from "@workspace/ui/components/switch";
import { useAppearance } from "@workspace/ui/lib/appearance";

import { setStoredAmbient } from "../ambient";
import { call } from "../bridge";
import { ErrorLine } from "../error-line";
import type { Platform, Snapshot } from "../ipc";
import { PanelInput } from "../panel-input";
import { platformMeta } from "../platform";
import { useCommand } from "../use-command";
import { SettingRow } from "./setting-row";
import { ShortcutRecorder } from "./shortcut-recorder";
import { useSetting } from "./use-setting";

const SAVED_MS = 2000;

/** General settings tab: connected instance, machine name, autostart, ambient motion, global shortcut, and CLI link. */
export function GeneralTab({
  snapshot,
  platform,
}: {
  snapshot: Pick<Snapshot, "auth" | "machine" | "settings">;
  platform: Platform;
}): JSX.Element {
  const { settings } = snapshot;

  return (
    <>
      <InstanceStrip
        host={snapshot.auth.host}
        appVersion={settings.appVersion}
      />
      <MachineNameSetting
        name={settings.machineName}
        registered={snapshot.machine.name}
      />
      <AutostartSetting autostart={settings.autostart} />
      <AmbientMotionSetting />
      <ShortcutSetting
        shortcut={settings.shortcut}
        error={settings.shortcutError}
        platform={platform}
      />
      <CliSetting installedAt={settings.cliInstalled} platform={platform} />
    </>
  );
}

function InstanceStrip({
  host,
  appVersion,
}: {
  host: string | null;
  appVersion: string;
}): JSX.Element {
  const { run, error } = useCommand();

  return (
    <div className="flex flex-col gap-1 border-b border-rule pb-2.5">
      <div className="flex items-baseline justify-between gap-3">
        <span className="min-w-0 truncate font-mono text-small text-ink">
          {host ?? "None"}
        </span>
        <span className="shrink-0 font-mono text-micro text-ink-faint tabular-nums">
          v{appVersion}
        </span>
      </div>
      {host !== null && (
        <Button
          variant="link"
          className="-ml-1 h-auto gap-0.5 self-start px-1 py-0 text-micro text-ink-soft hover:text-ink"
          onClick={() =>
            void run(() => call("open_web", { path: "/settings/devices" }))
          }
        >
          Devices on web
          <ArrowUpRight aria-hidden className="size-3" />
        </Button>
      )}
      <ErrorLine error={error} />
    </div>
  );
}

function MachineNameSetting({
  name,
  registered,
}: {
  name: string;
  registered: string | null;
}): JSX.Element {
  const id = useId();
  const { set, error } = useSetting("machineName");
  const [draft, setDraft] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const value = draft ?? name;

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) clearTimeout(timerRef.current);
    };
  }, []);

  async function commit(): Promise<void> {
    const next = value.trim();
    if (draft === null || next === "" || next === name) {
      setDraft(null);
      return;
    }
    if (await set(next)) {
      setDraft(null);
      setSaved(true);
      if (timerRef.current !== null) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        setSaved(false);
        timerRef.current = null;
      }, SAVED_MS);
    }
  }

  return (
    <SettingRow
      id={id}
      label="Machine name"
      labelFor={`${id}-input`}
      description="How this computer shows on the web and to your other machines."
      facts={
        <span className="inline-flex items-center gap-2">
          <span>
            {registered === null
              ? "Not registered"
              : `Registered as ${registered}`}
          </span>
          {saved && (
            <span role="status" className="text-art">
              Saved
            </span>
          )}
        </span>
      }
      error={error}
    >
      <PanelInput
        id={`${id}-input`}
        value={value}
        onChange={(event) => {
          setSaved(false);
          setDraft(event.target.value);
        }}
        onBlur={() => void commit()}
        onKeyDown={(event) => {
          if (event.key === "Enter") void commit();
        }}
        spellCheck={false}
        aria-describedby={`${id}-description`}
      />
    </SettingRow>
  );
}

function AutostartSetting({ autostart }: { autostart: boolean }): JSX.Element {
  const id = useId();
  const { set, error } = useSetting("autostart");

  return (
    <SettingRow
      id={id}
      label="Start at login"
      labelFor={`${id}-switch`}
      description="Open dit when you log in, so no save goes unrecorded."
      control={
        <Switch
          id={`${id}-switch`}
          checked={autostart}
          onCheckedChange={(next) => void set(next)}
          aria-describedby={`${id}-description`}
        />
      }
      error={error}
    />
  );
}

function AmbientMotionSetting(): JSX.Element {
  const id = useId();
  const ambient = useAppearance("ambient");

  return (
    <SettingRow
      id={id}
      label="Ambient motion"
      labelFor={`${id}-switch`}
      description="Drift the cover colour behind the open set. Off stops the drift and nothing else."
      control={
        <Switch
          id={`${id}-switch`}
          checked={ambient !== "off"}
          onCheckedChange={(checked) =>
            setStoredAmbient(checked ? "on" : "off")
          }
          aria-describedby={`${id}-description`}
        />
      }
    />
  );
}

function ShortcutSetting({
  shortcut,
  error: unregistered,
  platform,
}: {
  shortcut: string | null;
  /** Why the app could not register `shortcut`, when it could not. */
  error: string | null;
  platform: Platform;
}): JSX.Element {
  const id = useId();
  const { set, error } = useSetting("shortcut");
  const [refusal, setRefusal] = useState<string | null>(null);

  return (
    <SettingRow
      id={id}
      label="Global shortcut"
      description="Shows the panel from any app."
      control={
        <ShortcutRecorder
          id={`${id}-recorder`}
          accelerator={shortcut}
          platform={platform}
          onCapture={(accelerator) => void set(accelerator)}
          onClear={() => void set(null)}
          onRefusal={setRefusal}
          describedBy={`${id}-description`}
        />
      }
      error={refusal ?? error ?? unregistered}
    />
  );
}

function CliSetting({
  installedAt,
  platform,
}: {
  installedAt: string | null;
  platform: Platform;
}): JSX.Element {
  const id = useId();
  const { run, pending, error } = useCommand();

  if (installedAt !== null) {
    return (
      <SettingRow
        id={id}
        label="Command-line tool"
        description={
          <span
            title={installedAt}
            className="font-mono [overflow-wrap:anywhere]"
          >
            Installed at {installedAt}
          </span>
        }
        error={error}
      />
    );
  }

  return (
    <SettingRow
      id={id}
      label="Install the dit command"
      description={platformMeta(platform).cliInstallDescription}
      control={
        <Button
          variant="outline"
          aria-label="Install the dit command"
          disabled={pending}
          onClick={() => void run(() => call("install_cli"))}
        >
          Install
        </Button>
      }
      error={error}
    />
  );
}
