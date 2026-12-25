"use client";

import { LABEL } from "@workspace/ui/lib/shell";
import { cn } from "@workspace/ui/lib/utils";
import { useOffline } from "next/offline";
import { useEffect } from "react";

/**
 * Says the connection is gone, in normal flow above the app so it never covers
 * a masthead. Next holds navigations and server actions until the connection
 * returns rather than failing them, which is what "wait" means here.
 *
 * Flags `body[data-offline]` while visible so chrome rendered directly below
 * (`TopStrip`, `CenteredPageShell`) drops its own top safe-area inset instead
 * of double-padding under the status bar.
 */
export function OfflineBanner() {
  const isOffline = useOffline();

  useEffect(() => {
    document.body.toggleAttribute("data-offline", isOffline);
    return () => document.body.removeAttribute("data-offline");
  }, [isOffline]);

  return isOffline ? (
    <div
      role="status"
      className={cn(
        LABEL,
        "border-b border-rule bg-paper-sunk pt-[calc(0.5rem+env(safe-area-inset-top))] pr-[calc(var(--gutter)+env(safe-area-inset-right))] pb-2 pl-[calc(var(--gutter)+env(safe-area-inset-left))] text-center text-ink-soft"
      )}
    >
      Offline · pages and changes wait for a connection
    </div>
  ) : null;
}
