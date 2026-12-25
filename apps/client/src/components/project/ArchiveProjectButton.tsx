"use client";

import { setProjectArchived } from "@/actions/projects";
import type { TableActionResult } from "@/components/tables/generic-table-types";
import { ArchivedFlag } from "@/components/track/ArchivedFlag";
import { toastActionResult } from "@/lib/action-toast";
import { useFeedbackPolicy } from "@/lib/policies/provider";
import { isActionError } from "@workspace/api/lib/action-result";
import { Button } from "@workspace/ui/components/button";
import { SectionAction } from "@workspace/ui/components/layout/empty-section";
import { useTransition } from "react";

type ProjectRef = { projectId: number; projectName: string };

async function archiveProject(
  { projectId, projectName }: ProjectRef,
  archived: boolean
): Promise<TableActionResult> {
  const result = await setProjectArchived(projectId, archived);
  if (isActionError(result)) return { ok: false, message: result.error };
  return {
    ok: true,
    message: `${archived ? "Archived" : "Unarchived"} ${projectName}`,
    undo: () => archiveProject({ projectId, projectName }, !archived),
  };
}

function useArchiveProject(project: ProjectRef) {
  const { undoWindowMs } = useFeedbackPolicy();
  const [pending, startTransition] = useTransition();

  const run = (archived: boolean) =>
    startTransition(async () => {
      toastActionResult(await archiveProject(project, archived), undoWindowMs);
    });

  return { pending, run };
}

/** Archive or Unarchive for the settings' danger zone, with what it does. */
export function ArchiveProjectButton({
  archived,
  ...project
}: ProjectRef & { archived: boolean }) {
  const { pending, run } = useArchiveProject(project);

  return (
    <>
      <p className="max-w-[54ch] text-small text-pretty text-ink-soft">
        {archived
          ? `${project.projectName} is archived: it is left out of everyone's project list and switcher. Nothing in it has changed.`
          : `Archiving ${project.projectName} takes it out of everyone's project list and switcher. Everything in it stays, and you can bring it back at any time.`}
      </p>
      <Button
        variant="outline"
        size="sm"
        className="w-full"
        disabled={pending}
        onClick={() => run(!archived)}
      >
        {archived ? "Unarchive project" : "Archive project"}
      </Button>
    </>
  );
}

/** The project page's flag while it is archived, and its owner's way back. */
export function ArchivedProjectNote({
  canUnarchive,
  ...project
}: ProjectRef & { canUnarchive: boolean }) {
  const { pending, run } = useArchiveProject(project);

  return (
    <>
      <ArchivedFlag />
      {canUnarchive && (
        <SectionAction disabled={pending} onClick={() => run(false)}>
          Unarchive
        </SectionAction>
      )}
    </>
  );
}
