"use client";

import { DocsLink } from "@/components/navigation/DocsLink";
import { useOrigin } from "@/hooks/use-origin";
import { linkReach } from "@/lib/link-reach";
import { DOCS } from "@workspace/ui/lib/site";
import { cn } from "@workspace/ui/lib/utils";

const REACH = {
  computer:
    "Only this computer can open this link, because Projammr is open here at an address no other device can use.",
  network:
    "Only devices on your network can open this link, because of the address Projammr is open at here.",
};

/**
 * Said beside a link that is about to be sent, when the address it starts with
 * keeps it from whoever it is for. Nothing on an address the internet reaches.
 */
export function LinkReachNote({ className }: { className?: string }) {
  const reach = linkReach(useOrigin());
  if (!reach) return null;

  return (
    <p className={cn("text-small text-pretty text-ink", className)}>
      {REACH[reach]}{" "}
      <DocsLink href={DOCS.linkReach}>Who can open your links</DocsLink>
    </p>
  );
}
