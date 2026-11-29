"use client";

import { useParamWriter } from "@/hooks/use-param-writer";
import type { SessionCommit } from "@workspace/api/api";
import { useFormat } from "@workspace/ui/components/format-provider";
import {
  BranchGraph,
  type BranchGraphCompare,
} from "@workspace/ui/components/session-structure/branch-graph";
import {
  clearCompareHref,
  compareHref,
  type SessionBranch,
} from "@workspace/ui/lib/commit-log";
import { useRouter } from "next/navigation";
import { useMemo } from "react";

/**
 * Router-wired `BranchGraph`: clicking any two commits (including across
 * branches) writes `?from=&to=`, Escape clears them, and clicking a branch
 * lane chip switches `?branch=`.
 */
export function SessionBranchGraph({
  commits,
  branches,
  activeBranch,
  marked,
  historyHref,
  now,
  shallow = false,
  className,
}: {
  commits: readonly SessionCommit[];
  branches: readonly SessionBranch[];
  activeBranch: string;
  marked?: { from?: number | null; to?: number | null };
  historyHref: string;
  now: string;
  shallow?: boolean;
  className?: string;
}) {
  const router = useRouter();
  const format = useFormat();
  const { write } = useParamWriter({ shallow });
  const asOf = useMemo(() => new Date(now), [now]);

  const handleCompare = ({ fromId, toId }: BranchGraphCompare) => {
    if (shallow) {
      write({ from: String(fromId), to: String(toId) });
      return;
    }
    router.replace(compareHref(historyHref, fromId, toId), { scroll: false });
  };

  const handleClear = () => {
    if (shallow) {
      write({ from: null, to: null });
      return;
    }
    router.replace(clearCompareHref(historyHref), { scroll: false });
  };

  return (
    <BranchGraph
      commits={commits}
      branches={branches}
      activeBranch={activeBranch}
      marked={marked}
      format={format}
      asOf={asOf}
      onCompare={handleCompare}
      onClear={handleClear}
      onSelectBranch={(branch) => write({ branch })}
      className={className}
    />
  );
}
