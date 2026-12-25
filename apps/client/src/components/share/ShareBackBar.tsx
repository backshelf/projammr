import { BackLink } from "@/components/dock/BackLink";
import { PROJECTS_HREF } from "@/lib/utils";

/**
 * Minimal top bar shown only to signed-in members viewing a share link so
 * standalone PWA users can return to their workspace without exposing app
 * chrome to signed-out or guest listeners.
 */
export function ShareBackBar() {
  return (
    <div className="flex min-h-11 shrink-0 items-center border-b border-rule bg-paper pt-[env(safe-area-inset-top)] pr-[calc(var(--gutter)+env(safe-area-inset-right))] pl-[calc(var(--gutter)+env(safe-area-inset-left))] select-none [-webkit-touch-callout:none] [[data-offline]_&]:pt-0">
      <BackLink href={PROJECTS_HREF} />
    </div>
  );
}
