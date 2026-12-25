"use client";

import { ApiDownloadLink } from "@/components/download/ApiDownloadLink";
import { AppLink } from "@/components/navigation/AppLink";
import { useCopyText } from "@/components/copy-text/CopyTextProvider";
import { DotsHorizontal } from "@backshelf/icons";
import { Button } from "@workspace/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@workspace/ui/components/dropdown-menu";
import { IconButton } from "@workspace/ui/components/icon-button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@workspace/ui/components/tooltip";
import { useCoarsePointer } from "@workspace/ui/hooks/use-coarse-pointer";
import {
  compareHref,
  ditCheckoutCommand,
  type LogCommit,
} from "@workspace/ui/lib/commit-log";
import {
  offersSamplesZip,
  samplesIncluded,
  samplesLeftOut,
} from "@/lib/sample-state";
import {
  useNeedsDit,
  useOpenDeepLink,
} from "@/components/deep-link/DeepLinkProvider";
import { restoreHref } from "@/components/session/open-in-daw";
import type { ReactNode } from "react";

/** Under Restore until one of this user's machines is online with dit. */
const RESTORE_UNAVAILABLE = "Needs dit on this computer";

/** Said once the command is copied: where the line is meant to run. */
const COPIED =
  "Copied. Run it in the project folder on a computer that has this repo.";

/** Compare's tooltip: what the row is compared with. */
function commitCompareTip(commit: LogCommit): string {
  return commit.baselineSaveId != null
    ? `Compare with the commit before it on ${commit.branch}`
    : `Show what the first commit on ${commit.branch} holds`;
}

/** A menu item's second line: where it acts, or what it includes. */
const ItemHint = ({ children }: { children: ReactNode }) => (
  <span className="block text-micro text-ink-soft">{children}</span>
);

/**
 * What a commit row offers: Compare on the row (the commit as To and the one
 * before it as From), and the rest in its menu: Download set (the file as dit
 * pushed it), Download with samples (only while the hub holds one), Restore on
 * this computer (editors, never on a touch device, which has no dit to open a
 * `projammr://` link) and Copy dit command. Restore with no dit online says
 * what dit is and where to get it. `historyHref` is the history page's address
 * as it is shown, so a compare keeps its query.
 */
export function CommitRowActions({
  commit,
  historyHref,
  canEdit,
  restoreOn,
}: {
  commit: LogCommit;
  historyHref: string;
  canEdit: boolean;
  restoreOn: string | null;
}) {
  const coarse = useCoarsePointer();
  const copy = useCopyText();
  const openLink = useOpenDeepLink();
  const needsDit = useNeedsDit();
  const leftOut = samplesLeftOut(commit.samplesHeld, commit.samplesReferenced);

  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant="ghost" size="xs" asChild>
            <AppLink
              href={compareHref(
                historyHref,
                commit.baselineSaveId,
                commit.saveId
              )}
              scroll={false}
              aria-label={`Compare commit ${commit.shortId}`}
            >
              Compare
            </AppLink>
          </Button>
        </TooltipTrigger>
        <TooltipContent>{commitCompareTip(commit)}</TooltipContent>
      </Tooltip>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton aria-label={`More actions for commit ${commit.shortId}`}>
            <DotsHorizontal />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem asChild>
            <ApiDownloadLink
              href={`/api/commits/${commit.id}/set`}
              fallbackFilename={`commit-${commit.shortId}.als`}
            >
              <span>
                Download set
                {leftOut && <ItemHint>{leftOut}</ItemHint>}
              </span>
            </ApiDownloadLink>
          </DropdownMenuItem>
          {offersSamplesZip(commit.samplesHeld) && (
            <DropdownMenuItem asChild>
              <ApiDownloadLink
                href={`/api/commits/${commit.id}/archive`}
                fallbackFilename={`commit-${commit.shortId}.zip`}
              >
                <span>
                  Download with samples
                  <ItemHint>
                    {samplesIncluded(
                      commit.samplesHeld,
                      commit.samplesReferenced
                    )}
                  </ItemHint>
                </span>
              </ApiDownloadLink>
            </DropdownMenuItem>
          )}
          {canEdit && !coarse && (
            <DropdownMenuItem
              onSelect={() =>
                restoreOn != null
                  ? openLink(restoreHref(commit.id))
                  : needsDit()
              }
            >
              <span>
                Restore on this computer
                <ItemHint>
                  {restoreOn != null
                    ? `Restores on ${restoreOn}`
                    : RESTORE_UNAVAILABLE}
                </ItemHint>
                {leftOut && <ItemHint>{leftOut}</ItemHint>}
              </span>
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            onSelect={() =>
              void copy(ditCheckoutCommand(commit.hash), { success: COPIED })
            }
          >
            Copy dit command
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}
