import type { JSX } from "react";
import { Button } from "@workspace/ui/components/button";

import { call } from "../bridge";
import { ErrorLine } from "../error-line";
import type { OpenSet } from "../ipc";
import { useCommand } from "../use-command";

/**
 * Shown in place of the commit box when the open set is not tracked by a repo (`open.repo === null`): explains why
 * saves cannot be committed yet and, when the set lives in an untracked DAW project folder, offers a direct button
 * to track it.
 */
export function UntrackedNotice({
  open,
  hasRenameProposal = false,
}: {
  open: OpenSet;
  /** A rename proposal for this set is already shown above, so no separate waiting line is needed. */
  hasRenameProposal?: boolean;
}): JSX.Element | null {
  const { run, pending, error } = useCommand();
  const reason = open.untracked;

  if (reason?.kind === "pending-first-save") {
    if (hasRenameProposal) return null;
    return (
      <div className="flex flex-col gap-1">
        <p className="text-body text-ink">Waiting for first save&hellip;</p>
        <p className="text-small text-pretty text-ink-soft">
          {reason.name} will record this set as soon as the file finishes
          saving.
        </p>
      </div>
    );
  }

  if (reason?.kind === "project-folder") {
    return (
      <div className="flex flex-col gap-2.5">
        <div className="flex flex-col gap-1">
          <p className="text-body text-ink">This project isn&rsquo;t tracked</p>
          <p className="text-small text-pretty text-ink-soft">
            Track {reason.name} to keep every save and commit changes from here.
          </p>
        </div>
        <ErrorLine error={error} />
        <div>
          <Button
            size="lg"
            disabled={pending}
            onClick={() =>
              void run(() => call("track_folder", { folder: reason.folder }))
            }
          >
            {pending ? "Opening\u2026" : "Track this project"}
          </Button>
        </div>
      </div>
    );
  }

  if (reason?.kind === "nested-in-repo") {
    return (
      <div className="flex flex-col gap-1">
        <p className="text-body text-ink">
          Not tracked &mdash; inside a subfolder of {reason.name}
        </p>
        <p className="text-small text-pretty text-ink-soft">
          dit only tracks sets directly inside a project folder. Move this set
          up into {reason.name} to track it there.
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-1">
      <p className="text-body text-ink">Not tracked</p>
      <p className="text-small text-pretty text-ink-soft">
        Save this set inside a project folder to track it with dit.
      </p>
    </div>
  );
}
