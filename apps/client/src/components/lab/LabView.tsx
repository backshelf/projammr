"use client";

import { LAB_VIEW_SCOPE } from "@/components/commands/lab";
import {
  useCommandScope,
  useCommands,
  useInCommandRegistry,
} from "@/components/commands/provider";
import { Auditions } from "@/components/lab/Auditions";
import { Bounce } from "@/components/lab/Bounce";
import { labHasChanges } from "@/components/lab/lab-view-model";
import { MatchEq } from "@/components/lab/MatchEq";
import { RackComp } from "@/components/lab/RackComp";
import { RackEq } from "@/components/lab/RackEq";
import { RackReverb } from "@/components/lab/RackReverb";
import { SpeedPitch } from "@/components/lab/SpeedPitch";
import {
  useCompare,
  useLab,
  usePlayerActions,
} from "@/components/music-player/player-hooks";
import type { MusicPlayerTrack } from "@/components/music-player/types";
import { useLabPolicy } from "@/lib/policies/provider";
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
        <Kbd variant="bare" className="text-current opacity-65">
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
 * The Lab: time and pitch, the rack, how to hear it, and the bounce — the
 * sheet's third pane, in the register the loudness and spectrum blocks set.
 * Settings stay editable whatever the Lab's phase is; only the download and
 * failure copy live inside TIME & PITCH, where the engagement they are about
 * shows up first. An unmatched comparison (a coarse pointer's A/B, played on
 * the elements) never touches the Lab, so every affordance here — which all
 * need it — is hidden rather than left inert while one runs.
 */
export function LabView({
  current,
  audios,
}: {
  current: MusicPlayerTrack | null;
  audios: TrackAudioWithAsset[] | null;
}) {
  const compare = useCompare();
  const { settings, bypass } = useLab();
  const { setLabBypass, resetLab } = usePlayerActions();
  const labPolicy = useLabPolicy();
  const dirty = labHasChanges(settings, labPolicy);

  useCommandScope(
    LAB_VIEW_SCOPE,
    undefined,
    Boolean(current && !compare?.unmatched)
  );

  if (!current) {
    return <p className="shrink-0 text-lead text-ink-soft">Nothing playing</p>;
  }

  if (compare?.unmatched) {
    return (
      <p className="shrink-0 text-lead text-ink-soft">
        Not available while comparing on this device
      </p>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-base-ui-swipe-ignore>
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

      <div
        className={cn(
          "flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto overscroll-contain pt-3 pb-5",
          // Rows scrolling past either edge fade out rather than being cut
          // mid-line against the header or the transport.
          "[mask-image:linear-gradient(to_bottom,transparent,black_0.75rem,black_calc(100%-1.25rem),transparent)]"
        )}
      >
        <div
          className={cn(
            "flex flex-col gap-5 motion-ink",
            bypass && "opacity-60"
          )}
        >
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

          <LabSection title="Bounce">
            <Bounce current={current} />
          </LabSection>
        </div>
      </div>
    </div>
  );
}
