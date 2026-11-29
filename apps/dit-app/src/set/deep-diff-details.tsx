import type { JSX } from "react";
import {
  formatAutomationLabel,
  formatBarRange,
  formatDbTransition,
  formatMidiSummary,
  formatPanTransition,
  hasDeepTrackDetails,
  type DeepAutomationDiff,
  type DeepChangeStatus,
  type DeepClipDiff,
  type DeepDeviceDiff,
  type DeepMixerDiff,
  type DeepRoutingDiff,
  type DeepSectionDiff,
  type DeepTrackDiff,
} from "@workspace/session-diff";
import { pluralizeCount } from "@workspace/session-diff/format";
import { keyedByContent } from "@workspace/ui/lib/keyed";
import { LABEL } from "@workspace/ui/lib/shell";
import { cn } from "@workspace/ui/lib/utils";

const ARROW = "\u2192";
const EM_DASH = "\u2014";
const MINUS = "\u2212";

const STATUS_MARK: Record<
  DeepChangeStatus,
  { mark: string; tone: string; nameTone: string; word: string }
> = {
  added: {
    mark: "+",
    tone: "text-art",
    nameTone: "text-art",
    word: "Added",
  },
  removed: {
    mark: MINUS,
    tone: "text-ink-faint",
    nameTone: "text-ink-faint line-through",
    word: "Removed",
  },
  changed: {
    mark: "~",
    tone: "text-ink-soft",
    nameTone: "text-ink",
    word: "Changed",
  },
};

function GutterMark({ status }: { status: DeepChangeStatus }): JSX.Element {
  const { mark, tone, word } = STATUS_MARK[status];
  return (
    <span
      className={cn(
        "w-2.5 shrink-0 text-center font-sub text-micro leading-none",
        tone
      )}
    >
      <span aria-hidden>{mark}</span>
      <span className="sr-only">{word}</span>
    </span>
  );
}

function DetailGroup({
  title,
  children,
}: {
  title: string;
  children: JSX.Element | JSX.Element[];
}): JSX.Element {
  return (
    <div className="flex flex-col gap-1">
      <p className={cn(LABEL, "text-ink-faint")}>{title}</p>
      <div className="flex flex-col gap-1">{children}</div>
    </div>
  );
}

function KeyValueLine({
  label,
  value,
}: {
  label: string;
  value: string;
}): JSX.Element {
  return (
    <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-micro">
      <span className="truncate text-ink-soft">{label}</span>
      <span className="min-w-0 [overflow-wrap:anywhere] text-ink tabular-nums">
        {value}
      </span>
    </div>
  );
}

function formatStringTransition(
  from: string | null,
  to: string | null
): string {
  return `${from ?? EM_DASH} ${ARROW} ${to ?? EM_DASH}`;
}

function MixerLines({ mixer }: { mixer: DeepMixerDiff }): JSX.Element {
  return (
    <DetailGroup title="Mixer">
      <>
        {mixer.volumeDb != null && (
          <KeyValueLine
            label="Volume"
            value={formatDbTransition(mixer.volumeDb.from, mixer.volumeDb.to)}
          />
        )}
        {mixer.pan != null && (
          <KeyValueLine
            label="Pan"
            value={formatPanTransition(mixer.pan.from, mixer.pan.to)}
          />
        )}
        {mixer.muted != null && (
          <KeyValueLine
            label="Mute"
            value={
              mixer.muted.to === true
                ? "Muted"
                : mixer.muted.to === false
                  ? "Unmuted"
                  : "Changed"
            }
          />
        )}
        {keyedByContent(mixer.sends, (send) => send.target).map(
          ({ key, item: send }) => (
            <KeyValueLine
              key={key}
              label={`Send \u00b7 ${send.target}`}
              value={formatDbTransition(send.fromDb, send.toDb)}
            />
          )
        )}
      </>
    </DetailGroup>
  );
}

function RoutingLines({ routing }: { routing: DeepRoutingDiff }): JSX.Element {
  return (
    <DetailGroup title="Routing">
      <>
        {routing.input != null && (
          <KeyValueLine
            label="Input"
            value={formatStringTransition(routing.input.from, routing.input.to)}
          />
        )}
        {routing.output != null && (
          <KeyValueLine
            label="Output"
            value={formatStringTransition(
              routing.output.from,
              routing.output.to
            )}
          />
        )}
      </>
    </DetailGroup>
  );
}

function deviceFlags(device: DeepDeviceDiff): string[] {
  const flags: string[] = [];
  if (device.bypassed != null) {
    if (device.bypassed.to === true) flags.push("bypassed");
    else if (device.bypassed.to === false) flags.push("enabled");
  }
  if (device.blobChanged) flags.push("preset changed");
  if (device.rackChanged) flags.push("rack changed");
  return flags;
}

function DeviceLines({
  devices,
}: {
  devices: readonly DeepDeviceDiff[];
}): JSX.Element {
  return (
    <DetailGroup title="Devices">
      <ul className="flex flex-col gap-1.5">
        {keyedByContent(
          devices,
          (device) => `${device.tag}:${device.name}:${device.status}`
        ).map(({ key, item: device }) => {
          const flags = deviceFlags(device);
          return (
            <li key={key} className="flex flex-col gap-0.5">
              <div className="flex min-w-0 items-baseline gap-1.5 text-micro">
                <GutterMark status={device.status} />
                <span
                  className={cn(
                    "min-w-0 truncate",
                    STATUS_MARK[device.status].nameTone
                  )}
                >
                  {device.name}
                </span>
                {device.isPlugin && (
                  <span className={cn(LABEL, "shrink-0 text-ink-faint")}>
                    plugin
                  </span>
                )}
                {flags.length > 0 && (
                  <span className="ml-auto shrink-0 text-micro text-ink-soft">
                    {flags.join(" \u00b7 ")}
                  </span>
                )}
              </div>
              {(device.params.length > 0 ||
                (device.moreParamsCount ?? 0) > 0) && (
                <ul className="flex flex-col gap-0.5 pl-4">
                  {keyedByContent(device.params, (param) => param.name).map(
                    ({ key: paramKey, item: param }) => (
                      <li
                        key={paramKey}
                        className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-2 text-micro"
                      >
                        <span className="truncate text-ink-soft">
                          {param.name}
                        </span>
                        <span className="min-w-0 [overflow-wrap:anywhere] text-ink tabular-nums">
                          {formatStringTransition(param.from, param.to)}
                        </span>
                      </li>
                    )
                  )}
                  {device.moreParamsCount != null &&
                    device.moreParamsCount > 0 && (
                      <li className="text-micro text-ink-faint">
                        +{pluralizeCount(device.moreParamsCount, "more param")}
                      </li>
                    )}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </DetailGroup>
  );
}

function clipMetaParts(clip: DeepClipDiff): string[] {
  const parts: string[] = [];
  const range = formatBarRange(clip.barRange ?? null, clip.locator);
  if (range) parts.push(range);
  if (clip.sampleName && clip.sampleName !== clip.name) {
    parts.push(clip.sampleName);
  }
  if (clip.disabled != null) {
    if (clip.disabled.to === true) parts.push("muted");
    else if (clip.disabled.to === false) parts.push("unmuted");
  }
  if (clip.midiSummary) {
    const midi = formatMidiSummary(clip.midiSummary, clip.status);
    if (midi) parts.push(midi);
  } else if (clip.contentChanged) {
    parts.push(clip.kind === "audio" ? "audio edited" : "notes edited");
  }
  return parts;
}

function ClipLines({ clips }: { clips: readonly DeepClipDiff[] }): JSX.Element {
  return (
    <DetailGroup title="Clips">
      <ul className="flex flex-col gap-1">
        {keyedByContent(
          clips,
          (clip) =>
            `${clip.kind}:${clip.name || clip.sampleName || "clip"}:${clip.status}`
        ).map(({ key, item: clip }) => {
          const title = clip.name || clip.sampleName || "Untitled clip";
          const meta = clipMetaParts(clip);
          return (
            <li key={key} className="flex flex-col gap-0.5">
              <div className="flex min-w-0 items-baseline gap-1.5 text-micro">
                <GutterMark status={clip.status} />
                <span
                  className={cn(
                    "min-w-0 truncate",
                    STATUS_MARK[clip.status].nameTone
                  )}
                >
                  {title}
                </span>
                <span className={cn(LABEL, "ml-auto shrink-0 text-ink-faint")}>
                  {clip.kind}
                </span>
              </div>
              {meta.length > 0 && (
                <p className="pl-4 text-micro [overflow-wrap:anywhere] text-ink-soft tabular-nums">
                  {meta.join(" \u00b7 ")}
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </DetailGroup>
  );
}

function AutomationLines({
  automation,
}: {
  automation: readonly DeepAutomationDiff[];
}): JSX.Element {
  return (
    <DetailGroup title="Automation">
      <ul className="flex flex-col gap-0.5">
        {keyedByContent(
          automation,
          (item) => `${item.target}:${item.status}`
        ).map(({ key, item }) => (
          <li
            key={key}
            className="flex min-w-0 items-baseline gap-1.5 text-micro"
          >
            <GutterMark status={item.status} />
            <span className="min-w-0 [overflow-wrap:anywhere] text-ink-soft">
              {formatAutomationLabel(item)}
            </span>
          </li>
        ))}
      </ul>
    </DetailGroup>
  );
}

/** Compact, hairline-framed readout of one track's deep diff details sized for the 400px panel. */
export function DeepTrackDetails({
  track,
}: {
  track: DeepTrackDiff;
}): JSX.Element {
  const hasDetails = hasDeepTrackDetails(track);
  const hasRename = Boolean(track.previousName);
  const hasGroup = Boolean(track.groupPath && track.groupPath.length > 0);

  if (!hasDetails && !hasRename) {
    return (
      <p className="text-micro text-ink-soft">
        {track.status === "added"
          ? "Track added with no device or clip changes recorded."
          : track.status === "removed"
            ? "Track removed."
            : "No deeper mixer, device, clip, or automation changes."}
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-2.5">
      {(hasRename || hasGroup) && (
        <div className="flex flex-col gap-0.5 text-micro">
          {track.previousName && (
            <p className="[overflow-wrap:anywhere] text-ink-soft">
              Renamed from{" "}
              <span className="text-ink-faint line-through">
                {track.previousName}
              </span>
            </p>
          )}
          {track.groupPath && track.groupPath.length > 0 && (
            <p className="truncate text-ink-faint">
              In {track.groupPath.join(" / ")}
            </p>
          )}
        </div>
      )}
      {track.mixer != null && <MixerLines mixer={track.mixer} />}
      {track.routing != null && <RoutingLines routing={track.routing} />}
      {track.frozen != null && (
        <KeyValueLine
          label="Freeze"
          value={
            track.frozen.to === true
              ? "Frozen"
              : track.frozen.to === false
                ? "Unfrozen"
                : "Changed"
          }
        />
      )}
      {track.devices.length > 0 && <DeviceLines devices={track.devices} />}
      {track.clips.length > 0 && <ClipLines clips={track.clips} />}
      {track.automation.length > 0 && (
        <AutomationLines automation={track.automation} />
      )}
    </div>
  );
}

/** Compact readout of one non-track section's deep diff details (e.g. Master/Main, Scenes, Locators). */
export function DeepSectionDetails({
  section,
}: {
  section: DeepSectionDiff;
}): JSX.Element {
  const hasAny =
    section.mixer != null ||
    section.devices.length > 0 ||
    section.automation.length > 0 ||
    section.details.length > 0;

  if (!hasAny) {
    return <p className="text-micro text-ink-soft">Section content changed.</p>;
  }

  return (
    <div className="flex flex-col gap-2.5">
      {section.mixer != null && <MixerLines mixer={section.mixer} />}
      {section.devices.length > 0 && <DeviceLines devices={section.devices} />}
      {section.automation.length > 0 && (
        <AutomationLines automation={section.automation} />
      )}
      {section.details.length > 0 && (
        <ul className="flex flex-col gap-0.5 text-micro text-ink-soft">
          {keyedByContent(section.details, (line) => line).map(
            ({ key, item: line }) => (
              <li key={key} className="[overflow-wrap:anywhere]">
                {line}
              </li>
            )
          )}
        </ul>
      )}
    </div>
  );
}
