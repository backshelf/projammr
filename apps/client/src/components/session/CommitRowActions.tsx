"use client";

import { ApiDownloadLink } from "@/components/download/ApiDownloadLink";
import { AppLink } from "@/components/navigation/AppLink";
import { useCopied } from "@/hooks/use-copied";
import { Check, DotsHorizontal } from "@backshelf/icons";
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
import { offersSamplesZip, samplesIncluded } from "@/lib/sample-state";
import {
  useNeedsDit,
  useOpenDeepLink,
} from "@/components/deep-link/DeepLinkProvider";
import { restoreHref } from "@/components/session/open-in-daw";

/** What Restore says until one of this user's machines is online with dit. */
const RESTORE_UNAVAILABLE =
  "Needs dit on this computer. Press to see how to get it.";

/** The command's tooltip: where the copied line is meant to run. */
const COPY_HINT =
  "Run it in the project folder on a computer that has this repo.";

/** Compare's tooltip: what the row is compared with. */
function commitCompareTip(commit: LogCommit): string {
  return commit.baselineSaveId != null
    ? `Compare with the commit before it on ${commit.branch}`
    : `Show what the first commit on ${commit.branch} holds`;
}

/** Download set's tooltip: the branch and machine the set comes from. */
function commitDownloadTip(commit: LogCommit): string {
  const from = [commit.branch, commit.machineName]
    .filter((part) => part != null && part !== "")
    .join(" · ");
  return `Download the set from ${from}`;
}

/**
 * Restore on this computer with no dit online to answer
 * `projammr://dit/checkout/<id>`: pressing it says what dit is and where to get
 * it. Hidden from a viewer, who cannot restore.
 */
function RestoreButton() {
  const needsDit = useNeedsDit();

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="xs"
          aria-haspopup="dialog"
          className="text-ink-soft"
          onClick={needsDit}
        >
          Restore on this computer
        </Button>
      </TooltipTrigger>
      <TooltipContent>{RESTORE_UNAVAILABLE}</TooltipContent>
    </Tooltip>
  );
}

/** Restore on the machine that tracks the repo: opens the checkout for the commit. */
function RestoreOnButton({
  commit,
  machine,
}: {
  commit: LogCommit;
  machine: string;
}) {
  const open = useOpenDeepLink();

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="xs"
          onClick={() => open(restoreHref(commit.id))}
        >
          Restore on this computer
        </Button>
      </TooltipTrigger>
      <TooltipContent>{`Restores on ${machine}`}</TooltipContent>
    </Tooltip>
  );
}

/** Copies the `dit checkout` line for the commit and says "Copied". */
function CopyCommandButton({ commit }: { commit: LogCommit }) {
  const { copied, copy } = useCopied();

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={() => copy(ditCheckoutCommand(commit.hash))}
        >
          {copied ? (
            <>
              <Check data-icon="inline-start" aria-hidden />
              Copied
            </>
          ) : (
            "Copy dit command"
          )}
          <span className="sr-only">
            {copied
              ? ` dit command for commit ${commit.shortId}`
              : ` for commit ${commit.shortId}`}
          </span>
        </Button>
      </TooltipTrigger>
      <TooltipContent>{copied ? "Copied" : COPY_HINT}</TooltipContent>
    </Tooltip>
  );
}

/**
 * What a commit row offers: Compare (the row as To and the commit before it as
 * From), Download set (the file as dit pushed it), Download with samples (only while the hub holds one), Restore on this computer
 * (editors) and Copy dit command. Downloads and compare are open to every
 * member, viewers included. `historyHref` is the history page's address as it
 * is shown, so a compare keeps its query.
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
  const { copied, copy } = useCopied();
  const hasSamplesZip = offersSamplesZip(commit.samplesHeld);

  if (coarse) {
    // On touch devices, omit desktop-only `projammr://` restore and fold
    // secondary actions into one menu so buttons never wrap with overlapping
    // touch halos.
    return (
      <>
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
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton
              aria-label={`More actions for commit ${commit.shortId}`}
            >
              <DotsHorizontal />
            </IconButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem asChild>
              <ApiDownloadLink
                href={`/api/commits/${commit.id}/set`}
                fallbackFilename={`commit-${commit.shortId}.als`}
                aria-label={`Download set as of commit ${commit.shortId}`}
              >
                Download set
              </ApiDownloadLink>
            </DropdownMenuItem>
            {hasSamplesZip && (
              <DropdownMenuItem asChild>
                <ApiDownloadLink
                  href={`/api/commits/${commit.id}/archive`}
                  fallbackFilename={`commit-${commit.shortId}.zip`}
                >
                  Download with samples
                  <span className="sr-only">
                    {` for commit ${commit.shortId}, ${samplesIncluded(commit.samplesHeld, commit.samplesReferenced)}`}
                  </span>
                </ApiDownloadLink>
              </DropdownMenuItem>
            )}
            <DropdownMenuItem
              onSelect={() => copy(ditCheckoutCommand(commit.hash))}
            >
              {copied ? "Copied" : "Copy dit command"}
              <span className="sr-only">
                {copied
                  ? ` dit command for commit ${commit.shortId}`
                  : ` for commit ${commit.shortId}`}
              </span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </>
    );
  }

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
      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant="ghost" size="xs" asChild>
            <ApiDownloadLink
              href={`/api/commits/${commit.id}/set`}
              fallbackFilename={`commit-${commit.shortId}.als`}
              aria-label={`Download set as of commit ${commit.shortId}`}
            >
              Download set
            </ApiDownloadLink>
          </Button>
        </TooltipTrigger>
        <TooltipContent>{commitDownloadTip(commit)}</TooltipContent>
      </Tooltip>
      {hasSamplesZip && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="xs" asChild>
              <ApiDownloadLink
                href={`/api/commits/${commit.id}/archive`}
                fallbackFilename={`commit-${commit.shortId}.zip`}
              >
                Download with samples
                <span className="sr-only">
                  {` for commit ${commit.shortId}, ${samplesIncluded(commit.samplesHeld, commit.samplesReferenced)}`}
                </span>
              </ApiDownloadLink>
            </Button>
          </TooltipTrigger>
          <TooltipContent>
            {samplesIncluded(commit.samplesHeld, commit.samplesReferenced)}
          </TooltipContent>
        </Tooltip>
      )}
      {canEdit &&
        (restoreOn != null ? (
          <RestoreOnButton commit={commit} machine={restoreOn} />
        ) : (
          <RestoreButton />
        ))}
      <CopyCommandButton commit={commit} />
    </>
  );
}
