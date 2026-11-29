"use client";

import { useSessionDeepDiff } from "@/components/session/use-session-deep-diff";
import type { SaveMeta } from "@workspace/api/api";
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

type SessionSaveDiffCardProps = {
  sessionId: number;
  fromRef: string | null;
  toRef: string | null;
  beforeMeta: SaveMeta | null;
  afterMeta: SaveMeta;
  capabilities: readonly string[];
  saves: { before: SaveStamp | null; after: SaveStamp };
  daw?: string;
  asOf?: string;
  controlsKey: string;
  defaultMode: SaveDiffMode;
  when?: ReactNode;
};

/**
 * Client island wrapping `SaveDiffControls` + `SaveDiffCard` for standalone
 * RSC session pages (`modules/session/page.tsx` and `modules/session/history.tsx`).
 * Computes the viewer-formatted `SaveDiff` on the client and wires lazy
 * per-track deep-diff loading via `useSessionDeepDiff`.
 */
export function SessionSaveDiffCard({
  sessionId,
  fromRef,
  toRef,
  beforeMeta,
  afterMeta,
  capabilities,
  saves,
  daw,
  asOf,
  controlsKey,
  defaultMode,
  when,
}: SessionSaveDiffCardProps) {
  const format = useFormat();
  const diff = useMemo(
    () => diffSave(beforeMeta, afterMeta, capabilities, format),
    [beforeMeta, afterMeta, capabilities, format]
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
