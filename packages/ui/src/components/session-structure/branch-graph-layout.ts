import type { SessionCommit } from "@workspace/api/api";
import type { SessionBranch } from "@workspace/ui/lib/commit-log";
import { shortId } from "@workspace/ui/lib/commit-log";

export type BranchGraphCommit = Omit<SessionCommit, "mergeParentHash"> & {
  mergeParentHash?: string | null;
};

type BranchGraphLane = {
  name: string;
  index: number;
  isCurrent: boolean;
  isActive: boolean;
  headHash: string | null;
  commitCount: number;
};

export type BranchGraphNode = {
  id: number;
  hash: string;
  shortId: string;
  parentHash: string | null;
  mergeParentHash: string | null;
  branch: string;
  lane: number;
  row: number;
  message: string;
  kind: SessionCommit["kind"];
  committedAt: string;
  machineName: string | null;
  authorName: string | null;
  /** The commit's own save id, used as a compare endpoint; null when the commit has no saves loaded. */
  saveId: number | null;
  /** Epoch ms of the commit's own save (or committedAt), for chronological compare ordering. */
  saveTime: number;
  /** Branch names whose head points to this commit. */
  headBranches: string[];
  /** Parent commit's branch when this commit forks from another branch; null otherwise. */
  forkedFromBranch: string | null;
  /** True when another branch forks directly from this commit. */
  isForkPoint: boolean;
  /** Second parent's branch when this commit merges another branch and that parent is loaded; null otherwise. */
  mergedFromBranch: string | null;
};

export type BranchGraphEdge = {
  fromRow: number;
  fromLane: number;
  toRow: number;
  toLane: number;
  branch: string;
  /** True when parent and child live on different branch lanes. */
  isFork: boolean;
  /** True when this edge connects a merge commit to its second parent (`mergeParentHash`). */
  isMerge: boolean;
  isActive: boolean;
};

export type BranchGraphModel = {
  lanes: BranchGraphLane[];
  nodes: BranchGraphNode[];
  edges: BranchGraphEdge[];
};

export type BranchGraphCompare = {
  fromId: number;
  toId: number;
};

function ownSaveOf(commit: BranchGraphCommit) {
  const byTime = [...commit.saves].sort((a, b) =>
    a.fileUpdatedAt < b.fileUpdatedAt
      ? -1
      : a.fileUpdatedAt > b.fileUpdatedAt
        ? 1
        : a.id - b.id
  );
  return (
    byTime.findLast((save) => save.hash === commit.saveHash) ?? byTime.at(-1)
  );
}

/**
 * Pure topological layout for a session's all-branch commit history
 * (`GET /sessions/:id/commits` with `branch` omitted).
 *
 * Assigns each active branch a stable lane (`main` first, then `branches`
 * order, then any remaining branch names in commits), preserves newest-first
 * row order, connects every commit to its parent and optional merge parent
 * (including cross-branch fork and merge edges), and annotates head labels,
 * fork points, and merge sources.
 */
export function buildBranchGraph({
  commits,
  branches = [],
  activeBranch,
}: {
  commits: readonly BranchGraphCommit[];
  branches?: readonly SessionBranch[];
  activeBranch?: string | null;
}): BranchGraphModel {
  if (commits.length === 0) {
    return { lanes: [], nodes: [], edges: [] };
  }

  const branchInfoByName = new Map(branches.map((b) => [b.name, b]));
  const laneNames: string[] = [];
  const seenLanes = new Set<string>();
  const addLane = (name: string) => {
    if (seenLanes.has(name)) return;
    seenLanes.add(name);
    laneNames.push(name);
  };

  // Keep `main` anchored at lane 0 whenever present, then server branch order.
  if (
    branchInfoByName.has("main") ||
    commits.some((commit) => commit.branch === "main")
  ) {
    addLane("main");
  }
  for (const branch of branches) {
    if (commits.some((commit) => commit.branch === branch.name)) {
      addLane(branch.name);
    }
  }
  for (const commit of commits) {
    addLane(commit.branch);
  }

  const laneIndexByName = new Map(
    laneNames.map((name, index) => [name, index])
  );

  // Commits are newest first; break ties deterministically by id descending.
  const ordered = [...commits].sort((a, b) =>
    a.committedAt > b.committedAt
      ? -1
      : a.committedAt < b.committedAt
        ? 1
        : b.id - a.id
  );

  // Determine head commit hash for each branch (server headCommitHash if loaded,
  // else the newest commit on that branch).
  const headByBranch = new Map<string, string>();
  const commitCountByBranch = new Map<string, number>();
  for (const commit of ordered) {
    commitCountByBranch.set(
      commit.branch,
      (commitCountByBranch.get(commit.branch) ?? 0) + 1
    );
    if (!headByBranch.has(commit.branch)) {
      headByBranch.set(commit.branch, commit.hash);
    }
  }
  const loadedHashes = new Set(ordered.map((commit) => commit.hash));
  for (const branch of branches) {
    if (branch.headCommitHash && loadedHashes.has(branch.headCommitHash)) {
      headByBranch.set(branch.name, branch.headCommitHash);
    }
  }

  const headsByCommitHash = new Map<string, string[]>();
  for (const name of laneNames) {
    const hash = headByBranch.get(name);
    if (!hash) continue;
    const list = headsByCommitHash.get(hash);
    if (list) list.push(name);
    else headsByCommitHash.set(hash, [name]);
  }

  const nodes: BranchGraphNode[] = ordered.map((commit, row) => {
    const own = ownSaveOf(commit);
    const saveTime = Date.parse(own?.fileUpdatedAt ?? commit.committedAt) || 0;
    return {
      id: commit.id,
      hash: commit.hash,
      shortId: shortId(commit.hash),
      parentHash: commit.parentHash,
      mergeParentHash: commit.mergeParentHash ?? null,
      branch: commit.branch,
      lane: laneIndexByName.get(commit.branch) ?? 0,
      row,
      message: commit.message,
      kind: commit.kind,
      committedAt: commit.committedAt,
      machineName: commit.machineName,
      authorName: commit.authorName,
      saveId: own?.id ?? null,
      saveTime,
      headBranches: headsByCommitHash.get(commit.hash) ?? [],
      forkedFromBranch: null,
      isForkPoint: false,
      mergedFromBranch: null,
    };
  });

  const nodeByHash = new Map(nodes.map((node) => [node.hash, node]));
  const edges: BranchGraphEdge[] = [];

  for (const node of nodes) {
    if (node.parentHash) {
      const parent = nodeByHash.get(node.parentHash);
      if (parent) {
        const isFork = parent.lane !== node.lane;
        if (isFork) {
          node.forkedFromBranch = parent.branch;
          parent.isForkPoint = true;
        }
        edges.push({
          fromRow: node.row,
          fromLane: node.lane,
          toRow: parent.row,
          toLane: parent.lane,
          branch: node.branch,
          isFork,
          isMerge: false,
          isActive: activeBranch != null && node.branch === activeBranch,
        });
      }
    }

    if (node.mergeParentHash) {
      const mergeParent = nodeByHash.get(node.mergeParentHash);
      if (mergeParent) {
        node.mergedFromBranch = mergeParent.branch;
        edges.push({
          fromRow: node.row,
          fromLane: node.lane,
          toRow: mergeParent.row,
          toLane: mergeParent.lane,
          branch: mergeParent.branch,
          isFork: false,
          isMerge: true,
          isActive:
            activeBranch != null &&
            (node.branch === activeBranch ||
              mergeParent.branch === activeBranch),
        });
      }
    }
  }

  const lanes: BranchGraphLane[] = laneNames.map((name, index) => {
    const info = branchInfoByName.get(name);
    return {
      name,
      index,
      isCurrent: info?.isCurrent ?? false,
      isActive: activeBranch === name,
      headHash: headByBranch.get(name) ?? null,
      commitCount: info?.commitCount ?? commitCountByBranch.get(name) ?? 0,
    };
  });

  return { lanes, nodes, edges };
}

/**
 * Orders two graph nodes chronologically for `?from=&to=` comparison, matching
 * `knownSaves` ordering so cross-branch diffs always pair older -> newer.
 */
export function compareGraphNodes(
  a: Pick<BranchGraphNode, "saveId" | "saveTime">,
  b: Pick<BranchGraphNode, "saveId" | "saveTime">
): BranchGraphCompare | null {
  if (a.saveId == null || b.saveId == null || a.saveId === b.saveId) {
    return null;
  }
  const aBeforeB =
    a.saveTime < b.saveTime ||
    (a.saveTime === b.saveTime && a.saveId < b.saveId);
  return aBeforeB
    ? { fromId: a.saveId, toId: b.saveId }
    : { fromId: b.saveId, toId: a.saveId };
}
