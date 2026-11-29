"use client";

import { useParamWriter } from "@/hooks/use-param-writer";
import { useFormat } from "@workspace/ui/components/format-provider";
import { BranchPicker } from "@workspace/ui/components/session-structure/branch-picker";
import type { SessionBranch } from "@workspace/ui/lib/commit-log";
import { useMemo } from "react";

/**
 * Router-wired `BranchPicker`: writes `?branch=<name>` so structure, rail,
 * history, and Open in DAW update together from one URL parameter.
 */
export function SessionBranchPicker({
  branches,
  value,
  now,
  shallow = false,
  size = "sm",
  align = "start",
  className,
}: {
  branches: readonly SessionBranch[];
  value: string;
  /** Server-rendered ISO timestamp so hydration agrees on relative dates. */
  now?: string;
  shallow?: boolean;
  size?: "sm" | "default";
  align?: "start" | "center" | "end";
  className?: string;
}) {
  const format = useFormat();
  const { write, pending } = useParamWriter({ shallow });
  const asOf = useMemo(() => (now ? new Date(now) : undefined), [now]);

  return (
    <BranchPicker
      branches={branches}
      value={value}
      format={format}
      asOf={asOf}
      disabled={pending}
      size={size}
      align={align}
      className={className}
      onChange={(branch) => write({ branch })}
    />
  );
}
