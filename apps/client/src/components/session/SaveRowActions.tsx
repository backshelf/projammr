"use client";

import { ApiDownloadLink } from "@/components/download/ApiDownloadLink";
import { AppLink } from "@/components/navigation/AppLink";
import { Button } from "@workspace/ui/components/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@workspace/ui/components/tooltip";
import { isCoarsePointer } from "@workspace/ui/hooks/use-coarse-pointer";
import { compareHref, type LogSave } from "@workspace/ui/lib/commit-log";
import { toast } from "sonner";

/**
 * Why a save's set cannot be downloaded, or null when it can. A pruned save's
 * content was dropped by retention and never returns; the message names the
 * instance's retention days, which every member is told with the session.
 */
function unavailableReason(
  contentState: LogSave["contentState"],
  retentionDays: number
): string | null {
  if (contentState === "stored") return null;
  if (contentState === "pruned") {
    return `Content of uncommitted saves is kept for ${retentionDays} days; this one has expired.`;
  }
  return "This save was recorded without its content, so there is no set to download.";
}

/** Compare's tooltip: what the row is compared with. */
function saveCompareTip(save: LogSave): string {
  return save.previousId != null
    ? "Compare with the save before it"
    : "Show what this save holds";
}

/** Download set's tooltip: the machine the save was made on, when it is known. */
function saveDownloadTip(save: LogSave): string {
  return save.machineName
    ? `Download the set saved on ${save.machineName}`
    : "Download the set of this save";
}

/**
 * What a save row offers: Compare (with the save before it) and Download set,
 * which is disabled with the reason when the hub no longer holds the content.
 * A pruned save still compares: its chips and place stay. `historyHref` is the
 * history page's address as it is shown, so a compare keeps its query.
 */
export function SaveRowActions({
  save,
  historyHref,
  retentionDays,
}: {
  save: LogSave;
  historyHref: string;
  retentionDays: number;
}) {
  const reason = unavailableReason(save.contentState, retentionDays);
  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant="ghost" size="xs" asChild>
            <AppLink
              href={compareHref(historyHref, save.previousId, save.id)}
              scroll={false}
            >
              Compare
            </AppLink>
          </Button>
        </TooltipTrigger>
        <TooltipContent>{saveCompareTip(save)}</TooltipContent>
      </Tooltip>
      {reason == null ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="xs" asChild>
              <ApiDownloadLink
                href={`/api/saves/${save.id}/set`}
                fallbackFilename={`save-${save.id}.als`}
              >
                Download set
              </ApiDownloadLink>
            </Button>
          </TooltipTrigger>
          <TooltipContent>{saveDownloadTip(save)}</TooltipContent>
        </Tooltip>
      ) : (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="xs"
              aria-disabled="true"
              aria-label="Download set, unavailable"
              onClick={(e) => {
                e.preventDefault();
                if (isCoarsePointer()) toast.info(reason);
              }}
            >
              Download set
            </Button>
          </TooltipTrigger>
          <TooltipContent>{reason}</TooltipContent>
        </Tooltip>
      )}
    </>
  );
}
