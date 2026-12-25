"use client";

import { useSessionDeepDiff } from "@/components/session/use-session-deep-diff";
import { hydrateSaveDiff } from "@/lib/save-diff-wire";
import type { SaveMeta, SessionSaveDiff } from "@workspace/api/api";
import { changedTrackCount, diffSave } from "@workspace/session-diff";
import { useFormat } from "@workspace/ui/components/format-provider";
import {
  SaveDiffCard,
  type SaveStamp,
} from "@workspace/ui/components/session-structure/save-diff-card";
import {
  SaveDiffControls,
  SaveDiffModeSwitch,
  SaveDiffStepper,
  type SaveDiffMode,
} from "@workspace/ui/components/session-structure/save-diff-controls";
import { useMemo, type ReactNode } from "react";

/** Heads what the newest save changed, on a page about the set as it is. */
export const SINCE_PREVIOUS_SAVE = "Since the previous save";

type SessionSaveDiffCardProps = {
  sessionId: number;
  fromRef: string | null;
  toRef: string | null;
  saves: { before: SaveStamp | null; after: SaveStamp };
  daw?: string;
  asOf?: string;
  controlsKey: string;
  defaultMode: SaveDiffMode;
  when?: ReactNode;
  changesHeading?: string;
} & (
  | {
      wireDiff: SessionSaveDiff;
      beforeMeta?: never;
      afterMeta?: never;
      capabilities?: never;
    }
  | {
      wireDiff?: never;
      beforeMeta: SaveMeta | null;
      afterMeta: SaveMeta;
      capabilities: readonly string[];
    }
);

/**
 * Client island wrapping `SaveDiffControls` + `SaveDiffCard` for standalone
 * RSC session pages (`modules/session/page.tsx` and `modules/session/history.tsx`).
 * Either hydrates a server-computed `SessionSaveDiff` or computes `SaveDiff`
 * from metadata on the client, and wires lazy per-track deep-diff loading via
 * `useSessionDeepDiff`.
 */
export function SessionSaveDiffCard({
  sessionId,
  fromRef,
  toRef,
  wireDiff,
  beforeMeta,
  afterMeta,
  capabilities,
  saves,
  daw,
  asOf,
  controlsKey,
  defaultMode,
  when,
  changesHeading,
}: SessionSaveDiffCardProps) {
  const format = useFormat();
  const diff = useMemo(
    () =>
      wireDiff
        ? hydrateSaveDiff(wireDiff, format)
        : diffSave(beforeMeta ?? null, afterMeta!, capabilities!, format),
    [wireDiff, beforeMeta, afterMeta, capabilities, format]
  );
  const asOfDate = useMemo(
    () => (asOf != null ? new Date(asOf) : undefined),
    [asOf]
  );
  const deepDiffProps = useSessionDeepDiff(sessionId, fromRef, toRef);

  return (
    <SaveDiffControls
      key={controlsKey}
      changes={changedTrackCount(diff.structure)}
      defaultMode={defaultMode}
    >
      <SaveDiffCard
        diff={diff}
        saves={saves}
        daw={daw}
        asOf={asOfDate}
        format={format}
        when={when}
        changesHeading={changesHeading}
        actions={
          <>
            <SaveDiffModeSwitch />
            <SaveDiffStepper />
          </>
        }
        {...deepDiffProps}
      />
    </SaveDiffControls>
  );
}
