"use client";

import { CommandKeys } from "@/components/hotkeys/CommandKeys";
import { usePlayerActions } from "@/components/music-player/player-hooks";
import type { CompareState } from "@/components/music-player/player-store";
import {
  hearSideLabel,
  sideLabel,
} from "@/components/track-audio/compare-view";
import { SegmentedPill } from "@workspace/ui/components/segmented-pill";

const SIDES = ["a", "b"] as const;

/**
 * The swap of a ready comparison, naming the version on each side, with the
 * key that does the same beside it.
 */
export function CompareSwitch({
  comparing,
  version,
}: {
  comparing: Pick<CompareState, "active" | "b">;
  /** The A side's version. */
  version: number | undefined;
}) {
  const { swapCompare } = usePlayerActions();
  const versions = { a: version, b: comparing.b.trackAudio?.version };
  return (
    <span className="inline-flex max-w-full items-center">
      <SegmentedPill
        aria-label="Compare versions"
        options={SIDES.map((side) => ({
          value: side,
          label: sideLabel(side, versions[side]),
          "aria-label": hearSideLabel(side, versions[side]),
        }))}
        value={comparing.active}
        onValueChange={(side) => {
          if (side !== comparing.active) swapCompare();
        }}
      />
      <CommandKeys id="swap-compare" />
    </span>
  );
}
