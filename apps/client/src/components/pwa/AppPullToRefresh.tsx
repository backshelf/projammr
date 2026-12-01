"use client";

import { PullToRefresh } from "@workspace/ui/components/pull-to-refresh";
import { useRouter } from "next/navigation";
import { useCallback, type ReactNode } from "react";

/**
 * Connects `PullToRefresh` to Next's `router.refresh()` for signed-in app
 * pages so standalone PWA users can pull down from `scrollTop === 0` to
 * re-read server data.
 */
export function AppPullToRefresh({ children }: { children: ReactNode }) {
  const router = useRouter();
  const handleRefresh = useCallback(() => {
    router.refresh();
  }, [router]);

  return (
    <PullToRefresh onRefresh={handleRefresh} className="h-full">
      {children}
    </PullToRefresh>
  );
}
