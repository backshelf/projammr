"use client";

import {
  useNeedsDit,
  useOpenDeepLink,
} from "@/components/deep-link/DeepLinkProvider";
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
import { cn } from "@workspace/ui/lib/utils";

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
  const needsDit = useNeedsDit();

  // `projammr://` hands off to the desktop dit app, which cannot run on touch
  // devices and would trigger an invalid-address error in mobile browsers.
  if (coarse) return null;

  // With no dit to open it, the button explains what it is missing instead.
  const waiting = href == null;
  const openInDaw = () => (href == null ? needsDit() : open(href));

  const button = compact ? (
    <IconButton
      aria-haspopup={waiting ? "dialog" : undefined}
      onClick={openInDaw}
      aria-label="Open in DAW"
      className={cn("coarse:hidden", waiting && "text-ink-faint")}
    >
      <ExternalLink />
    </IconButton>
  ) : (
    <Button
      variant="outline"
      aria-haspopup={waiting ? "dialog" : undefined}
      onClick={openInDaw}
      className={cn("coarse:hidden", waiting && "text-ink-soft")}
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
