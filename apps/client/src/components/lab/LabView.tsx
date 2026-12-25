"use client";

import { LAB_VIEW_SCOPE } from "@/components/commands/lab";
import {
  useCommandScope,
  useCommands,
  useInCommandRegistry,
} from "@/components/commands/provider";
import { Auditions } from "@/components/lab/Auditions";
import { Bounce } from "@/components/lab/Bounce";
import { MatchEq } from "@/components/lab/MatchEq";
import { RackComp } from "@/components/lab/RackComp";
import { RackEq } from "@/components/lab/RackEq";
import { RackReverb } from "@/components/lab/RackReverb";
import { SpeedPitch } from "@/components/lab/SpeedPitch";
import {
  useCompare,
  useLabBypass,
  useLabDirty,
  usePlayerActions,
} from "@/components/music-player/player-hooks";
import type { MusicPlayerTrack } from "@/components/music-player/types";
import type { TrackAudioWithAsset } from "@workspace/api/api";
import { Button } from "@workspace/ui/components/button";
import { Kbd } from "@workspace/ui/components/kbd";
import { TogglePill } from "@workspace/ui/components/toggle-pill";
import { useIsApplePlatform } from "@workspace/ui/hooks/use-apple-platform";
import { formatAriaKeyShortcuts, formatCombo } from "@workspace/ui/lib/keymap";
import { SECTION_TITLE } from "@workspace/ui/lib/shell";
import { cn } from "@workspace/ui/lib/utils";
import type { ReactNode } from "react";

/** A section head in the rail's caption shape, over a hairline that separates
 *  it from whatever came before — the Lab's own version of `SectionHead` for
 *  a surface with no room for its full layout. */
function LabSection({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-3 border-t border-rule pt-4 first:border-t-0 first:pt-0">
      <h3 className={SECTION_TITLE}>{title}</h3>
      {children}
    </section>
  );
}

function RegistryBypassToggle({
  bypass,
  onPressedChange,
}: {
  bypass: boolean;
  onPressedChange: (pressed: boolean) => void;
}) {
  const commands = useCommands();
  const apple = useIsApplePlatform();
  const keys =
    commands.find((command) => command.id === "toggle-lab-bypass")?.keys ?? [];
  const primary = keys[0];
  const ariaKeyShortcuts = formatAriaKeyShortcuts(keys, apple);

  return (
    <TogglePill
      pressed={bypass}
      onPressedChange={onPressedChange}
      aria-keyshortcuts={ariaKeyShortcuts}
    >
      <span>Bypass</span>
      {primary !== undefined && (
        <Kbd variant="bare" className="coarse:hidden">
          {formatCombo(primary, apple)}
        </Kbd>
      )}
    </TogglePill>
  );
}

function BypassToggle({
  bypass,
  onPressedChange,
}: {
  bypass: boolean;
  onPressedChange: (pressed: boolean) => void;
}) {
  const inRegistry = useInCommandRegistry();
  if (inRegistry) {
    return (
      <RegistryBypassToggle bypass={bypass} onPressedChange={onPressedChange} />
    );
  }
  return (
    <TogglePill pressed={bypass} onPressedChange={onPressedChange}>
      <span>Bypass</span>
    </TogglePill>
  );
}

/**
 * The Lab's header bar: owns the Bypass toggle, Reset all button, and the `b`
 * shortcut so `LabView` and its seven sections never re-render when bypass or
 * dirty state changes.
 */
function LabHeader() {
  const bypass = useLabBypass();
  const dirty = useLabDirty();
  const { setLabBypass, resetLab } = usePlayerActions();

  return (
    <div className="flex shrink-0 items-center justify-between gap-2 border-b border-rule pb-2.5">
      <BypassToggle
        bypass={bypass}
        onPressedChange={(pressed) => setLabBypass(pressed)}
      />
      <Button
        variant="ghost"
        size="xs"
        onClick={resetLab}
        disabled={!dirty && !bypass}
      >
        Reset all
      </Button>
    </div>
  );
}

/** Marks the rack sections while bypassed without re-rendering its children or dimming active text. */
function LabBypassDimmer({ children }: { children: ReactNode }) {
  const bypass = useLabBypass();
  return (
    <div
      data-slot="lab-bypass-frame"
      data-bypassed={bypass ? "" : undefined}
      className={cn(
        "flex flex-col gap-5 motion-ink",
        bypass &&
          "border-l-2 border-dashed border-rule-strong pl-3 [&_[data-slot=eq-curve-fill]]:fill-rule/40 [&_[data-slot=eq-curve-stroke]]:stroke-rule-strong"
      )}
    >
      {bypass && (
        <p
          data-slot="lab-bypass-banner"
          className="rounded-xs border border-dashed border-rule-strong bg-paper-sunk px-2.5 py-1.5 font-mono text-micro text-ink-soft"
        >
          Bypassed — hearing dry audio; controls remain editable.
        </p>
      )}
      {children}
    </div>
  );
}

/**
 * The Lab: time and pitch, the rack, how to hear it, and the bounce — the
 * sheet's third pane, in the register the loudness and spectrum blocks set.
 * Settings stay editable whatever the Lab's phase is; only the download and
 * failure copy live inside TIME & PITCH, where the engagement they are about
 * shows up first. An unmatched comparison (a coarse pointer's A/B, played on
 * the elements) never touches the Lab, so the pane pauses with a recovery
 * action to end the comparison and return to Lab controls in place.
 */
export function LabView({
  current,
  audios,
}: {
  current: MusicPlayerTrack | null;
  audios: TrackAudioWithAsset[] | null;
}) {
  const compare = useCompare();
  const { endCompare } = usePlayerActions();

  useCommandScope(
    LAB_VIEW_SCOPE,
    undefined,
    Boolean(current && !compare?.unmatched)
  );

  if (!current) {
    return <p className="shrink-0 text-lead text-ink-soft">Nothing playing</p>;
  }

  if (compare?.unmatched) {
    const side = compare.active === "b" ? "b" : "a";
    const activeTrack = side === "b" ? compare.b : current;
    const version = activeTrack?.trackAudio?.version;
    const sideLabel =
      version != null
        ? `${side.toUpperCase()} (v${version})`
        : side.toUpperCase();

    return (
      <div className="flex flex-col items-start gap-3">
        <div className="flex flex-col gap-1">
          <p className="text-lead text-ink">
            The Lab is paused while comparing on this device
          </p>
          <p className="text-small text-ink-soft">
            Listening to {sideLabel}. End the comparison to return to Lab
            controls.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={endCompare}>
          End comparison
        </Button>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-base-ui-swipe-ignore>
      <LabHeader />

      <div
        className={cn(
          "flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto overscroll-contain pt-3 pb-5",
          // Rows scrolling past either edge fade out rather than being cut
          // mid-line against the header or the transport.
          "[mask-image:linear-gradient(to_bottom,transparent,black_0.75rem,black_calc(100%-1.25rem),transparent)]"
        )}
      >
        <LabBypassDimmer>
          <LabSection title="Time & pitch">
            <SpeedPitch />
          </LabSection>

          <LabSection title="Rack">
            <RackEq />
            <RackComp />
            <RackReverb />
          </LabSection>

          <LabSection title="Hear it as">
            <Auditions lufs={current.trackAudio?.lufs ?? null} />
            <MatchEq current={current} audios={audios} />
          </LabSection>
        </LabBypassDimmer>

        <LabSection title="Bounce">
          <Bounce current={current} />
        </LabSection>
      </div>
    </div>
  );
}
