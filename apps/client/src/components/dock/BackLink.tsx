"use client";

import { AppLink } from "@/components/navigation/AppLink";
import { hasInAppNavigation } from "@/components/pwa/KeyboardInsetSync";
import { ChevronLeft } from "@backshelf/icons";
import { LABEL } from "@workspace/ui/lib/shell";
import { cn } from "@workspace/ui/lib/utils";
import { useRouter } from "next/navigation";
import type { MouseEvent } from "react";

type NavigationEntryLike = { index?: number; url?: string | null };
type NavigationLike = {
  canGoBack?: boolean;
  currentEntry?: NavigationEntryLike | null;
  entries?: () => NavigationEntryLike[];
};

/**
 * Whether browser history has a previous entry on this same origin so
 * `router.back()` returns within the app instead of exiting or stranding the
 * user on a cold landing.
 */
export function canNavigateBackInApp(): boolean {
  if (typeof window === "undefined") return false;

  const nav = (window as unknown as { navigation?: NavigationLike }).navigation;
  if (nav && typeof nav.entries === "function" && nav.currentEntry) {
    const entries = nav.entries();
    const index = nav.currentEntry.index ?? -1;
    if (index <= 0) return false;
    const previousUrl = entries[index - 1]?.url;
    if (!previousUrl) return false;
    try {
      return new URL(previousUrl).origin === window.location.origin;
    } catch {
      return false;
    }
  }

  if (window.history.length <= 1) return false;
  if (hasInAppNavigation()) return true;
  if (document.referrer) {
    try {
      return new URL(document.referrer).origin === window.location.origin;
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * Top-strip back control. Uses browser history back when returning within
 * same-origin app navigation so the user lands back on the exact page they
 * came from, and falls back to `href` on cold landings or modified clicks.
 */
export function BackLink({ href }: { href: string }) {
  const router = useRouter();

  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    if (!canNavigateBackInApp()) return;
    event.preventDefault();
    router.back();
  };

  return (
    <AppLink
      href={href}
      onClick={handleClick}
      className={cn(
        LABEL,
        "flex min-h-11 items-center gap-1 text-ink select-none [-webkit-touch-callout:none]"
      )}
    >
      <ChevronLeft className={"size-4"} />
      Back
    </AppLink>
  );
}
