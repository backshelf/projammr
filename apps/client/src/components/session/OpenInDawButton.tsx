"use client";

import { useOpenDeepLink } from "@/components/deep-link/DeepLinkProvider";
import {
  type DitHolder,
  openInDawTarget,
} from "@/components/session/open-in-daw";
import { ExternalLink } from "@backshelf/icons";
import { Button } from "@workspace/ui/components/button";
import { IconButton } from "@workspace/ui/components/icon-button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@workspace/ui/components/tooltip";
import { useCoarsePointer } from "@workspace/ui/hooks/use-coarse-pointer";

export function OpenInDawButton({
  sessionId,
  holder,
  branch,
  compact = false,
}: {
  sessionId: number;
  holder: DitHolder | null;
  branch?: string | null;
  compact?: boolean;
}) {
  const open = useOpenDeepLink();
  const coarse = useCoarsePointer();
  const { href, tooltip } = openInDawTarget(sessionId, holder, branch);
  const disabled = href == null;

  // `projammr://` hands off to the desktop dit app, which cannot run on touch
  // devices and would trigger an invalid-address error in mobile browsers.
  if (coarse) return null;

  const openInDaw = () => {
    if (!disabled) open(href);
  };

  const button = compact ? (
    <IconButton
      aria-disabled={disabled || undefined}
      onClick={openInDaw}
      aria-label="Open in DAW"
      className="coarse:hidden"
    >
      <ExternalLink />
    </IconButton>
  ) : (
    <Button
      variant="outline"
      aria-disabled={disabled || undefined}
      onClick={openInDaw}
      className="coarse:hidden"
    >
      <ExternalLink data-icon="inline-start" />
      Open in DAW
    </Button>
  );

  return (
    <Tooltip>
      <TooltipTrigger asChild>{button}</TooltipTrigger>
      <TooltipContent>{tooltip}</TooltipContent>
    </Tooltip>
  );
}
