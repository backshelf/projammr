import { useId, type JSX } from "react";
import { Button } from "@workspace/ui/components/button";
import { sectionTitle } from "@workspace/ui/components/layout/section-head";

import { call } from "../bridge";
import { ErrorLine } from "../error-line";
import type { RenameProposal } from "../ipc";
import { useCommand } from "../use-command";

/**
 * Detected set rename proposals: renders nothing when none are waiting, or one quiet hairline-marked card per
 * proposal asking whether to preserve history (`accept_rename`) or track the new file fresh (`decline_rename`).
 */
export function RenameProposals({
  proposals,
}: {
  proposals: readonly RenameProposal[];
}): JSX.Element | null {
  if (proposals.length === 0) return null;
  return (
    <div className="flex flex-col gap-3">
      {proposals.map((proposal) => (
        <RenameProposalCard
          key={`${proposal.repo}:${proposal.oldSetId}:${proposal.newFile}`}
          proposal={proposal}
        />
      ))}
    </div>
  );
}

function RenameProposalCard({
  proposal,
}: {
  proposal: RenameProposal;
}): JSX.Element {
  const headingId = useId();
  const { run, pending, error } = useCommand();

  function accept(): void {
    void run(() =>
      call("accept_rename", {
        repo: proposal.repo,
        oldSetId: proposal.oldSetId,
        newFile: proposal.newFile,
      })
    );
  }

  function decline(): void {
    void run(() =>
      call("decline_rename", {
        repo: proposal.repo,
        oldSetId: proposal.oldSetId,
        newFile: proposal.newFile,
      })
    );
  }

  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-2 border-l-2 border-art pl-3"
    >
      <h2 id={headingId} className={sectionTitle()}>
        Set renamed?
      </h2>
      <p className="text-small text-pretty [overflow-wrap:anywhere] text-ink-soft">
        <span className="text-ink" title={proposal.oldFile}>
          {proposal.oldName}
        </span>{" "}
        went missing and{" "}
        <span className="text-ink" title={proposal.newFile}>
          {proposal.newName}
        </span>{" "}
        looks like the same set.
      </p>
      <div className="flex flex-wrap items-center gap-1.5">
        <Button disabled={pending} onClick={accept}>
          Keep history
        </Button>
        <Button variant="outline" disabled={pending} onClick={decline}>
          Track as new set
        </Button>
      </div>
      <ErrorLine error={error} />
    </section>
  );
}
