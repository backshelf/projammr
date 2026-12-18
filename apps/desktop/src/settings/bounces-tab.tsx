import { useId, useState, type JSX } from "react";
import { ArrowUpRight } from "@backshelf/icons";
import { Button } from "@workspace/ui/components/button";
import {
  Collapsible,
  CollapsibleChevron,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@workspace/ui/components/collapsible";
import { useFormat } from "@workspace/ui/components/format-provider";

import { call } from "../bridge";
import { ErrorLine } from "../error-line";
import type { Platform, Settings as SettingsValues, Snapshot } from "../ipc";
import { PanelInput } from "../panel-input";
import { platformMeta } from "../platform";
import { useCommand } from "../use-command";
import { ForgetList } from "./forget-list";
import { PathList } from "./path-list";
import { humanizeFingerprint, shortenHome } from "./paths";
import { SettingRow } from "./setting-row";
import { useSetting } from "./use-setting";

/** A whole number of megabytes: digits only, so a stray unit or sign is refused rather than guessed at. */
const WHOLE_NUMBER = /^\d{1,9}$/;

/** Bounces settings tab: upload cap, watch/excluded roots, and ignored bounces & folders. */
export function BouncesTab({
  snapshot,
  platform,
}: {
  snapshot: Pick<Snapshot, "auth" | "settings">;
  platform: Platform;
}): JSX.Element {
  const { settings } = snapshot;
  const meta = platformMeta(platform);
  const ignoredCount =
    settings.rejectedFiles.length + settings.neverHereFolders.length;

  return (
    <>
      <MaxUploadSetting megabytes={settings.maxUploadMb} />
      <FoldersSetting
        settingKey="watchRoots"
        label="Watch for bounces in"
        paths={settings.watchRoots}
        home={settings.home}
        emptyNotice={meta.emptyWatchRootsNotice}
      />
      <ExcludedSetting
        builtIn={settings.builtInExcluded}
        paths={settings.excluded}
        home={settings.home}
      />
      <IgnoredDisclosure
        count={ignoredCount}
        host={snapshot.auth.host}
        files={settings.rejectedFiles}
        folders={settings.neverHereFolders}
        home={settings.home}
      />
    </>
  );
}

function MaxUploadSetting({ megabytes }: { megabytes: number }): JSX.Element {
  const id = useId();
  const { set, error } = useSetting("maxUploadMb");
  const [draft, setDraft] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  const value = draft ?? String(megabytes);

  async function commit(): Promise<void> {
    if (draft === null) return;
    const next = draft.trim();
    if (!WHOLE_NUMBER.test(next)) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    if (Number(next) === megabytes || (await set(Number(next)))) {
      setDraft(null);
    }
  }

  return (
    <SettingRow
      id={id}
      label="Max upload size"
      labelFor={`${id}-input`}
      description="The largest bounce dit uploads. 0 means no limit."
      error={
        invalid
          ? "Enter a whole number of megabytes, or 0 for no limit."
          : error
      }
      control={
        <div className="flex items-center gap-1.5">
          <PanelInput
            id={`${id}-input`}
            inputMode="numeric"
            value={value}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={() => void commit()}
            onKeyDown={(event) => {
              if (event.key === "Enter") void commit();
            }}
            aria-invalid={invalid || undefined}
            aria-describedby={`${id}-description ${id}-error`}
            className="w-16 text-right font-mono tabular-nums"
          />
          <span className="font-mono text-micro text-ink-soft">MB</span>
        </div>
      }
    />
  );
}

function FoldersSetting({
  settingKey,
  label,
  paths,
  home,
  emptyNotice,
  children,
}: {
  settingKey: "watchRoots" | "excluded";
  label: string;
  paths: string[];
  home: string;
  emptyNotice?: string;
  children?: JSX.Element | false;
}): JSX.Element {
  const id = useId();
  const { set, error } = useSetting(settingKey);
  const [pickError, setPickError] = useState<string | null>(null);

  return (
    <SettingRow id={id} label={label} error={pickError ?? error}>
      <PathList
        id={`${id}-add`}
        labelledBy={`${id}-label`}
        paths={paths}
        home={home}
        emptyNotice={emptyNotice}
        onChange={(next) => {
          setPickError(null);
          void set(next);
        }}
        onError={setPickError}
      />
      {children}
    </SettingRow>
  );
}

/** The person's excluded folders, with the built-in exclusions collapsed behind a disclosure. */
function ExcludedSetting({
  builtIn,
  paths,
  home,
}: {
  builtIn: string[];
  paths: string[];
  home: string;
}): JSX.Element {
  return (
    <FoldersSetting
      settingKey="excluded"
      label="Never look in"
      paths={paths}
      home={home}
    >
      {builtIn.length > 0 && (
        <Collapsible className="pt-1">
          <CollapsibleTrigger className="flex items-center gap-1.5 text-micro text-ink-soft hover:text-ink">
            <CollapsibleChevron />
            <span>
              {builtIn.length} built-in{" "}
              {builtIn.length === 1 ? "exclusion" : "exclusions"}
            </span>
          </CollapsibleTrigger>
          <CollapsibleContent className="pt-1.5">
            <p className="text-micro text-pretty text-ink-faint">
              Always skipped: {builtIn.join(", ")}.
            </p>
          </CollapsibleContent>
        </Collapsible>
      )}
    </FoldersSetting>
  );
}

/** Collapsed disclosure holding files marked "Not a bounce" and folders marked "Never here". */
function IgnoredDisclosure({
  count,
  host,
  files,
  folders,
  home,
}: {
  count: number;
  host: string | null;
  files: SettingsValues["rejectedFiles"];
  folders: string[];
  home: string;
}): JSX.Element {
  const { run, error } = useCommand();

  return (
    <div className="border-t border-rule py-2.5">
      <Collapsible>
        <CollapsibleTrigger className="flex w-full items-center gap-1.5 text-left text-small text-ink-soft hover:text-ink">
          <CollapsibleChevron />
          <span className="tabular-nums">
            Ignored bounces &amp; folders ({count})
          </span>
        </CollapsibleTrigger>
        <CollapsibleContent className="flex flex-col gap-3 pt-2.5">
          <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
            <p className="text-micro text-pretty text-ink-soft">
              Not-a-bounce choices sync across devices.
            </p>
            {host !== null && (
              <Button
                variant="link"
                className="-ml-1 h-auto gap-0.5 px-1 py-0 text-micro text-ink-soft hover:text-ink"
                onClick={() =>
                  void run(() =>
                    call("open_web", { path: "/settings/devices" })
                  )
                }
              >
                Manage on web
                <ArrowUpRight aria-hidden className="size-3" />
              </Button>
            )}
          </div>
          <ErrorLine error={error} />
          <RejectedFilesSetting files={files} home={home} />
          <NeverHereSetting folders={folders} home={home} />
        </CollapsibleContent>
      </Collapsible>
    </div>
  );
}

/** The files marked "Not a bounce", each one to take back. */
function RejectedFilesSetting({
  files,
  home,
}: {
  files: SettingsValues["rejectedFiles"];
  home: string;
}): JSX.Element {
  const id = useId();
  const format = useFormat();
  const { run, error } = useCommand();
  const items = files.map((file) => ({
    key: file.fingerprint,
    title: file.name ?? humanizeFingerprint(file.fingerprint, format.bytes),
    rawTitle: file.name === null ? file.fingerprint : undefined,
    detail: file.folder ? shortenHome(file.folder, home) : null,
    rawDetail: file.folder,
  }));

  return (
    <div className="flex flex-col gap-1.5">
      <span id={`${id}-label`} className="text-micro text-ink">
        Files marked Not a bounce
      </span>
      <ForgetList
        labelledBy={`${id}-label`}
        items={items}
        empty="No file is marked."
        onForget={(item) =>
          void run(() => call("forget_rejection", { fingerprint: item.key }))
        }
      />
      <ErrorLine error={error} />
    </div>
  );
}

/** The folders marked "Never here", each one to take back. */
function NeverHereSetting({
  folders,
  home,
}: {
  folders: string[];
  home: string;
}): JSX.Element {
  const id = useId();
  const { run, error } = useCommand();
  const items = folders.map((folder) => ({
    key: folder,
    title: shortenHome(folder, home),
    rawTitle: folder,
  }));

  return (
    <div className="flex flex-col gap-1.5">
      <span id={`${id}-label`} className="text-micro text-ink">
        Folders marked Never here
      </span>
      <ForgetList
        labelledBy={`${id}-label`}
        items={items}
        empty="No folder is marked."
        onForget={(item) =>
          void run(() => call("forget_never_here", { folder: item.key }))
        }
      />
      <ErrorLine error={error} />
    </div>
  );
}
