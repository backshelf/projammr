"use client";

import { DeleteEntityAction } from "@/components/editing/DeleteEntityAction";
import { archiveTracks, unarchiveTracks } from "@/entities/track/archive";
import { toastActionResult } from "@/lib/action-toast";
import { useFeedbackPolicy } from "@/lib/policies/provider";
import { SectionAction } from "@workspace/ui/components/layout/empty-section";
import { useRouter } from "next/navigation";
import { useState } from "react";

type TrackRef = { projectId: number; trackId: number; title: string };

/** Runs an archive command on one track and toasts its result, Undo included. */
function useArchiveCommand(
  command: typeof archiveTracks,
  { projectId, trackId, title }: TrackRef
) {
  const router = useRouter();
  const { undoWindowMs } = useFeedbackPolicy();
  const [pending, setPending] = useState(false);

  const run = async () => {
    setPending(true);
    try {
      toastActionResult(
        await command({
          projectId,
          selection: { ids: [trackId] },
          title,
          router,
        }),
        undoWindowMs
      );
    } finally {
      setPending(false);
    }
  };

  return { pending, run };
}

/**
 * The track's lifecycle actions at the foot of the rail: Archive then Delete
 * for a live track, Delete alone for an archived one, whose Unarchive sits
 * beside its flag in the byline instead.
 */
export function TrackRailActions({
  archived,
  loss,
  ...track
}: TrackRef & { archived: boolean; loss: string }) {
  const archive = useArchiveCommand(archiveTracks, track);

  return (
    <div className={"flex flex-col items-start gap-1.5"}>
      {!archived && (
        <SectionAction disabled={archive.pending} onClick={archive.run}>
          Archive track
        </SectionAction>
      )}
      <DeleteEntityAction
        kind="track"
        projectId={track.projectId}
        id={track.trackId}
        title={track.title}
        loss={loss}
      />
    </div>
  );
}

/** The byline's way back for an archived track, beside its Archived flag. */
export function UnarchiveAction(track: TrackRef) {
  const unarchive = useArchiveCommand(unarchiveTracks, track);

  return (
    <SectionAction disabled={unarchive.pending} onClick={unarchive.run}>
      Unarchive
    </SectionAction>
  );
}
