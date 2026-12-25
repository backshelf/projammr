"use client";

import { DeleteEntityAction } from "@/components/editing/DeleteEntityAction";
import { DuplicateEntityAction } from "@/components/editing/DuplicateEntityAction";
import type { ArchiveCommand } from "@/entities/archive";
import {
  archiveCollections,
  unarchiveCollections,
} from "@/entities/collection/archive";
import { archiveTracks, unarchiveTracks } from "@/entities/track/archive";
import { toastActionResult } from "@/lib/action-toast";
import { useFeedbackPolicy } from "@/lib/policies/provider";
import { SectionAction } from "@workspace/ui/components/layout/empty-section";
import { useRouter } from "next/navigation";
import { useState } from "react";

type ArchivableKind = "track" | "collection";

type ArchivableRef = {
  kind: ArchivableKind;
  projectId: number;
  id: number;
  title: string;
};

const COMMANDS: Record<
  ArchivableKind,
  { archive: ArchiveCommand; unarchive: ArchiveCommand }
> = {
  track: { archive: archiveTracks, unarchive: unarchiveTracks },
  collection: { archive: archiveCollections, unarchive: unarchiveCollections },
};

/** Runs an archive command on one row and toasts its result, Undo included. */
function useArchiveCommand(
  command: ArchiveCommand,
  { projectId, id, title }: ArchivableRef
) {
  const router = useRouter();
  const { undoWindowMs } = useFeedbackPolicy();
  const [pending, setPending] = useState(false);

  const run = async () => {
    setPending(true);
    try {
      toastActionResult(
        await command({ projectId, selection: { ids: [id] }, title, router }),
        undoWindowMs
      );
    } finally {
      setPending(false);
    }
  };

  return { pending, run };
}

/**
 * The lifecycle actions at the foot of a page's rail: Duplicate, Archive and
 * Delete for a live row; an archived one has no Archive, its Unarchive sitting
 * beside its flag in the byline instead.
 */
export function LifecycleRailActions({
  archived,
  loss,
  ...row
}: ArchivableRef & { archived: boolean; loss: string }) {
  const archive = useArchiveCommand(COMMANDS[row.kind].archive, row);

  return (
    <div className={"flex flex-col items-start gap-1.5"}>
      <DuplicateEntityAction {...row} />
      {!archived && (
        <SectionAction disabled={archive.pending} onClick={archive.run}>
          Archive {row.kind}
        </SectionAction>
      )}
      <DeleteEntityAction {...row} loss={loss} />
    </div>
  );
}

/** The byline's way back for an archived row, beside its Archived flag. */
export function UnarchiveAction(row: ArchivableRef) {
  const unarchive = useArchiveCommand(COMMANDS[row.kind].unarchive, row);

  return (
    <SectionAction disabled={unarchive.pending} onClick={unarchive.run}>
      Unarchive
    </SectionAction>
  );
}
