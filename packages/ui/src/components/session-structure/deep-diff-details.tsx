import {
  formatAutomationLabel,
  formatBarRange,
  formatDbTransition,
  formatMidiSummary,
  formatPanTransition,
  type DeepAutomationDiff,
  type DeepChangeStatus,
  type DeepClipDiff,
  type DeepDeviceDiff,
  type DeepDiff,
  type DeepMixerDiff,
  type DeepRoutingDiff,
  type DeepSectionDiff,
  type DeepTrackDiff,
} from "@workspace/session-diff";
import { keyedByContent } from "@workspace/ui/lib/keyed";
import { sampleFileName } from "@workspace/ui/lib/sample-path";
import { LABEL } from "@workspace/ui/lib/shell";
import { cn } from "@workspace/ui/lib/utils";
import { IconPiano, IconWaveSine } from "@tabler/icons-react";
import type { ReactNode } from "react";

/**
 * Fetch and availability state for lazy deep-diff loading across `StructureOutline`
 * and `SaveDiffCard`.
 *
 * @public
 */
export type DeepDiffStatus =
  "idle" | "loading" | "ok" | "pruned" | "unavailable" | "error";

/**
 * Optional deep-diff props shared by `StructureOutline` and `SaveDiffCard` so
 * callers can wire lazy fetching cleanly.
 *
 * @public
 */
export type DeepDiffOutlineProps = {
  deepDiff?: DeepDiff | null;
  deepDiffStatus?: DeepDiffStatus;
  deepDiffReason?: string | null;
  onRequestDeepDiff?: () => void;
};

/** @public */
export type DeepTrackDetailsProps = {
  track: DeepTrackDiff;
  className?: string;
};

/** @public */
export type DeepSectionDetailsProps = {
  section: DeepSectionDiff;
  className?: string;
};

const STATUS_META: Record<
  DeepChangeStatus,
  { mark: string; markTone: string; textTone: string; word: string }
> = {
  added: {
    mark: "+",
    markTone: "text-art",
    textTone: "text-art",
    word: "Added",
  },
  removed: {
    mark: "−",
    markTone: "text-ink-faint",
    textTone: "text-ink-soft line-through decoration-ink-faint",
    word: "Removed",
  },
  changed: {
    mark: "~",
    markTone: "text-ink-soft",
    textTone: "text-ink",
    word: "Changed",
  },
};

const SECTION_LABELS: Record<string, string> = {
  MasterTrack: "Master track",
  MainTrack: "Main track",
  Locators: "Locators",
  Scenes: "Scenes",
  Transport: "Transport",
};

function formatSectionTag(tag: string): string {
  const known = SECTION_LABELS[tag];
  if (known) return known;
  const spaced = tag
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim();
  if (!spaced) return "Section";
  return spaced.charAt(0).toUpperCase() + spaced.slice(1).toLowerCase();
}

function StatusMark({ status }: { status: DeepChangeStatus }) {
  const meta = STATUS_META[status];
  return (
    <span
      className={cn(
        "w-2.5 shrink-0 text-center font-sub text-micro leading-none",
        meta.markTone
      )}
    >
      <span aria-hidden>{meta.mark}</span>
      <span className="sr-only">{meta.word}</span>
    </span>
  );
}

/** Renders a `"from → to"` transition with `from` in soft ink and `to` in ink. */
function TransitionText({
  from,
  to,
  className,
}: {
  from: string | null;
  to: string | null;
  className?: string;
}) {
  return (
    <span className={cn("tabular-nums", className)}>
      <span className="text-ink-soft">{from ?? "—"}</span>
      <span className="text-ink-faint"> → </span>
      <span className="text-ink">{to ?? "—"}</span>
    </span>
  );
}

/** Splits an already-formatted `"from → to"` readout so `from` stays soft and `to` reads in full ink. */
function FormattedTransition({
  value,
  className,
}: {
  value: string;
  className?: string;
}) {
  const arrowIndex = value.indexOf(" → ");
  if (arrowIndex === -1) {
    return (
      <span className={cn("text-ink tabular-nums", className)}>{value}</span>
    );
  }
  const from = value.slice(0, arrowIndex);
  const to = value.slice(arrowIndex + 3);
  return <TransitionText from={from} to={to} className={className} />;
}

function formatBoolLabel(
  value: boolean | null,
  trueLabel: string,
  falseLabel: string
): string | null {
  if (value === true) return trueLabel;
  if (value === false) return falseLabel;
  return null;
}

function hasMixerChanges(mixer: DeepMixerDiff | null | undefined): boolean {
  if (!mixer) return false;
  return (
    mixer.volumeDb != null ||
    mixer.pan != null ||
    mixer.muted != null ||
    mixer.sends.length > 0
  );
}

function hasRoutingChanges(
  routing: DeepRoutingDiff | null | undefined
): boolean {
  if (!routing) return false;
  return routing.input != null || routing.output != null;
}

function DetailSubsection({
  title,
  first = false,
  children,
}: {
  title: string;
  first?: boolean;
  children: ReactNode;
}) {
  return (
    <section className={cn(!first && "border-t border-rule pt-2.5")}>
      <h4 className={cn(LABEL, "mb-1.5 text-ink-soft")}>{title}</h4>
      {children}
    </section>
  );
}

function MixerAndRoutingGrid({
  mixer,
  routing,
  frozen,
}: {
  mixer?: DeepMixerDiff | null;
  routing?: DeepRoutingDiff | null;
  frozen?: { from: boolean | null; to: boolean | null } | null;
}) {
  const entries: { key: string; label: string; value: ReactNode }[] = [];

  if (mixer?.volumeDb != null) {
    entries.push({
      key: "volume",
      label: "Volume",
      value: (
        <FormattedTransition
          value={formatDbTransition(mixer.volumeDb.from, mixer.volumeDb.to)}
        />
      ),
    });
  }

  if (mixer?.pan != null) {
    entries.push({
      key: "pan",
      label: "Pan",
      value: (
        <FormattedTransition
          value={formatPanTransition(mixer.pan.from, mixer.pan.to)}
        />
      ),
    });
  }

  if (mixer?.muted != null) {
    entries.push({
      key: "mute",
      label: "Mute",
      value: (
        <TransitionText
          from={formatBoolLabel(mixer.muted.from, "Muted", "Active")}
          to={formatBoolLabel(mixer.muted.to, "Muted", "Active")}
        />
      ),
    });
  }

  if (mixer && mixer.sends.length > 0) {
    for (const { key, item: send } of keyedByContent(
      mixer.sends,
      (s) => s.target
    )) {
      entries.push({
        key: `send:${key}`,
        label: `Send · ${send.target}`,
        value: (
          <FormattedTransition
            value={formatDbTransition(send.fromDb, send.toDb)}
          />
        ),
      });
    }
  }

  if (routing?.input != null) {
    entries.push({
      key: "input",
      label: "Input",
      value: <TransitionText from={routing.input.from} to={routing.input.to} />,
    });
  }

  if (routing?.output != null) {
    entries.push({
      key: "output",
      label: "Output",
      value: (
        <TransitionText from={routing.output.from} to={routing.output.to} />
      ),
    });
  }

  if (frozen != null) {
    entries.push({
      key: "frozen",
      label: "Freeze",
      value: (
        <TransitionText
          from={formatBoolLabel(frozen.from, "Frozen", "Unfrozen")}
          to={formatBoolLabel(frozen.to, "Frozen", "Unfrozen")}
        />
      ),
    });
  }

  if (entries.length === 0) return null;

  return (
    <dl className="grid gap-x-6 gap-y-1.5 sm:grid-cols-2">
      {entries.map((entry) => (
        <div
          key={entry.key}
          className="flex min-w-0 items-baseline justify-between gap-3 text-small"
        >
          <dt className="truncate text-ink-soft">{entry.label}</dt>
          <dd className="shrink-0 text-right">{entry.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function HairlineTag({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center rounded-sm border border-rule-strong bg-paper/60 px-1.5 py-0.5 text-micro leading-none text-ink-soft",
        className
      )}
    >
      {children}
    </span>
  );
}

function DeviceList({ devices }: { devices: readonly DeepDeviceDiff[] }) {
  if (devices.length === 0) return null;

  return (
    <ul className="flex flex-col gap-2">
      {keyedByContent(
        devices,
        (device) => `${device.status}:${device.tag}:${device.name}`
      ).map(({ key, item: device }) => {
        const tone = STATUS_META[device.status].textTone;
        const moreCount = device.moreParamsCount ?? 0;
        const hasParams = device.params.length > 0 || moreCount > 0;

        return (
          <li key={key} className="flex flex-col gap-1">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <StatusMark status={device.status} />
              <span className={cn("text-small", tone)}>{device.name}</span>
              {device.isPlugin && (
                <span className={cn(LABEL, "text-ink-faint")}>Plugin</span>
              )}
              {device.bypassed != null && (
                <TransitionText
                  from={formatBoolLabel(device.bypassed.from, "Bypassed", "On")}
                  to={formatBoolLabel(device.bypassed.to, "Bypassed", "On")}
                  className="text-micro"
                />
              )}
              {device.blobChanged && (
                <HairlineTag>Preset / state changed</HairlineTag>
              )}
              {device.rackChanged && (
                <HairlineTag>Rack chain edited</HairlineTag>
              )}
            </div>

            {hasParams && (
              <div className="ml-1 border-l border-rule pl-3.5">
                {device.params.length > 0 && (
                  <dl className="flex flex-col gap-1">
                    {keyedByContent(device.params, (p) => p.name).map(
                      ({ key: paramKey, item: param }) => (
                        <div
                          key={paramKey}
                          className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 text-micro"
                        >
                          <dt className="min-w-0 truncate text-ink-soft">
                            {param.name}
                          </dt>
                          <dd className="shrink-0">
                            <TransitionText from={param.from} to={param.to} />
                          </dd>
                        </div>
                      )
                    )}
                  </dl>
                )}
                {moreCount > 0 && (
                  <div className="mt-1">
                    <HairlineTag className="border-rule tabular-nums">
                      +{moreCount} more
                    </HairlineTag>
                  </div>
                )}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function ClipList({ clips }: { clips: readonly DeepClipDiff[] }) {
  if (clips.length === 0) return null;

  return (
    <ul className="flex flex-col gap-1.5">
      {keyedByContent(
        clips,
        (clip) =>
          `${clip.status}:${clip.kind}:${clip.name}:${clip.barRange?.join("-") ?? ""}`
      ).map(({ key, item: clip }) => {
        const tone = STATUS_META[clip.status].textTone;
        const KindIcon = clip.kind === "midi" ? IconPiano : IconWaveSine;
        const rangeLabel = formatBarRange(clip.barRange ?? null, clip.locator);
        const midiLabel = clip.midiSummary
          ? formatMidiSummary(clip.midiSummary, clip.status)
          : "";
        const sampleLabel = clip.sampleName
          ? sampleFileName(clip.sampleName)
          : null;
        const hasSpecificDetail =
          Boolean(sampleLabel) || Boolean(midiLabel) || clip.disabled != null;

        return (
          <li
            key={key}
            className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-small"
          >
            <StatusMark status={clip.status} />
            <KindIcon
              size={12}
              aria-hidden
              className="shrink-0 self-center text-ink-faint"
            />
            <span className={cn("min-w-0 truncate", tone)}>
              {clip.name || "Untitled clip"}
            </span>
            {sampleLabel && (
              <span
                className="min-w-0 truncate text-micro text-ink-soft"
                title={clip.sampleName ?? undefined}
              >
                {sampleLabel}
              </span>
            )}
            {rangeLabel && (
              <span className="text-micro text-ink-soft tabular-nums">
                {rangeLabel}
              </span>
            )}
            {clip.disabled != null && (
              <TransitionText
                from={formatBoolLabel(clip.disabled.from, "Disabled", "Active")}
                to={formatBoolLabel(clip.disabled.to, "Disabled", "Active")}
                className="text-micro"
              />
            )}
            {midiLabel && (
              <span className="text-micro text-ink-soft tabular-nums">
                {midiLabel}
              </span>
            )}
            {clip.contentChanged &&
              !hasSpecificDetail &&
              clip.status === "changed" && (
                <span className="text-micro text-ink-soft">Edited</span>
              )}
          </li>
        );
      })}
    </ul>
  );
}

function AutomationList({
  automation,
}: {
  automation: readonly DeepAutomationDiff[];
}) {
  if (automation.length === 0) return null;

  return (
    <ul className="flex flex-col gap-1">
      {keyedByContent(
        automation,
        (item) => `${item.status}:${item.target}`
      ).map(({ key, item }) => (
        <li key={key} className="flex items-baseline gap-2 text-small">
          <StatusMark status={item.status} />
          <span className={STATUS_META[item.status].textTone}>
            {formatAutomationLabel(item)}
          </span>
        </li>
      ))}
    </ul>
  );
}

/**
 * Structured deep-diff readout for a single track: mixer & routing transitions,
 * device chain parameter/state changes, audio/MIDI clip edits, and automation lanes.
 *
 * @public
 */
export function DeepTrackDetails({ track, className }: DeepTrackDetailsProps) {
  const showMixerRouting =
    hasMixerChanges(track.mixer) ||
    hasRoutingChanges(track.routing) ||
    track.frozen != null;
  const showDevices = track.devices.length > 0;
  const showClips = track.clips.length > 0;
  const showAutomation = track.automation.length > 0;

  if (!showMixerRouting && !showDevices && !showClips && !showAutomation) {
    return null;
  }

  const sections: { key: string; title: string; content: ReactNode }[] = [];

  if (showMixerRouting) {
    sections.push({
      key: "mixer-routing",
      title: "Mixer & Routing",
      content: (
        <MixerAndRoutingGrid
          mixer={track.mixer}
          routing={track.routing}
          frozen={track.frozen}
        />
      ),
    });
  }

  if (showDevices) {
    sections.push({
      key: "devices",
      title: "Devices",
      content: <DeviceList devices={track.devices} />,
    });
  }

  if (showClips) {
    sections.push({
      key: "clips",
      title: "Clips",
      content: <ClipList clips={track.clips} />,
    });
  }

  if (showAutomation) {
    sections.push({
      key: "automation",
      title: "Automation",
      content: <AutomationList automation={track.automation} />,
    });
  }

  return (
    <div
      data-slot="deep-track-details"
      className={cn("flex flex-col gap-2.5", className)}
    >
      {sections.map((section, index) => (
        <DetailSubsection
          key={section.key}
          title={section.title}
          first={index === 0}
        >
          {section.content}
        </DetailSubsection>
      ))}
    </div>
  );
}

/**
 * Structured deep-diff readout for a non-track set section such as Master/Main,
 * Locators, or Scenes.
 *
 * @public
 */
export function DeepSectionDetails({
  section,
  className,
}: DeepSectionDetailsProps) {
  const showMixer = hasMixerChanges(section.mixer);
  const showDevices = section.devices.length > 0;
  const showAutomation = section.automation.length > 0;
  const showDetails = section.details.length > 0;

  return (
    <article
      data-slot="deep-section-details"
      data-section-tag={section.tag}
      className={cn(
        "flex flex-col gap-2 border-l border-rule-strong py-1.5 pl-3",
        className
      )}
    >
      <header className="flex items-baseline gap-2">
        <StatusMark status={section.status} />
        <h4 className={cn("text-small", STATUS_META[section.status].textTone)}>
          {formatSectionTag(section.tag)}
        </h4>
      </header>

      {showMixer && <MixerAndRoutingGrid mixer={section.mixer} />}
      {showDevices && (
        <div>
          <p className={cn(LABEL, "mb-1 text-ink-soft")}>Devices</p>
          <DeviceList devices={section.devices} />
        </div>
      )}
      {showAutomation && (
        <div>
          <p className={cn(LABEL, "mb-1 text-ink-soft")}>Automation</p>
          <AutomationList automation={section.automation} />
        </div>
      )}
      {showDetails && (
        <ul className="flex flex-col gap-1">
          {keyedByContent(section.details, (detail) => detail).map(
            ({ key, item: detail }) => (
              <li key={key} className="text-micro text-ink-soft tabular-nums">
                {detail}
              </li>
            )
          )}
        </ul>
      )}
    </article>
  );
}

/** Non-track deep diff footer rendered at the bottom of `StructureOutline`:
 *  changed sections, replaced samples, and truncation notice. */
export function DeepDiffExtras({ deepDiff }: { deepDiff: DeepDiff }) {
  const hasSections = deepDiff.sections.length > 0;
  const hasReplaced = deepDiff.samplesReplaced.length > 0;

  if (!hasSections && !hasReplaced && !deepDiff.truncated) return null;

  return (
    <>
      {hasSections && (
        <div
          data-slot="deep-diff-sections"
          className="border-t border-rule px-2 py-3"
        >
          <h3 className={cn(LABEL, "mb-2 text-ink-soft")}>Set sections</h3>
          <div className="flex flex-col gap-3">
            {keyedByContent(
              deepDiff.sections,
              (section) => `${section.status}:${section.tag}`
            ).map(({ key, item: section }) => (
              <DeepSectionDetails key={key} section={section} />
            ))}
          </div>
        </div>
      )}

      {hasReplaced && (
        <div
          data-slot="deep-diff-samples-replaced"
          className="border-t border-rule px-2 py-3"
        >
          <h3 className={cn(LABEL, "mb-1.5 text-ink-soft")}>
            Samples replaced
          </h3>
          <ul className="flex flex-wrap gap-x-3 gap-y-1 font-mono text-micro text-ink-soft">
            {keyedByContent(deepDiff.samplesReplaced, (path) => path).map(
              ({ key, item: path }) => (
                <li key={key}>
                  <span aria-hidden className="text-ink-faint">
                    ~{" "}
                  </span>
                  <span className="text-ink" title={path}>
                    {sampleFileName(path)}
                  </span>
                </li>
              )
            )}
          </ul>
        </div>
      )}

      {deepDiff.truncated && (
        <div
          role="status"
          data-slot="deep-diff-truncated"
          className="border-t border-rule px-2 py-2.5 text-micro text-ink-soft"
        >
          Deep diff truncated — some lower-priority changes were omitted.
        </div>
      )}
    </>
  );
}
