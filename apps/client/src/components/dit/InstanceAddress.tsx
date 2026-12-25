"use client";

import CopyButton from "@/components/CopyButton";
import { useOrigin } from "@/hooks/use-origin";

/** The address dit asks for: the one this page was opened at. */
export function InstanceAddress() {
  const origin = useOrigin();

  return (
    <div className="flex min-h-7 items-center gap-2">
      <code className="min-w-0 font-mono text-body wrap-anywhere text-ink">
        {origin}
      </code>
      {origin && <CopyButton value={origin} label="Copy address" />}
    </div>
  );
}
