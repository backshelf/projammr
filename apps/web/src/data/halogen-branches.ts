import type { BranchGraphCommit } from "@workspace/ui/components/session-structure/branch-graph-layout";
import type { SessionBranch } from "@workspace/ui/lib/commit-log";

import { HALOGEN_SET } from "@/data/halogen-saves";

const ALT = "alt-outro";

type Commit = {
  hash: string;
  at: string;
  message: string;
  branch?: typeof ALT;
  parent?: string;
  merges?: string;
};

/** Halogen's commits, newest first. Those on `main` are the demo catalogue's
 * own (`packages/demo/src/catalogue.ts`); the `alt-outro` branch the last of
 * them merges is invented here, after the example in the docs. */
const LOG: Commit[] = [
  {
    hash: "c41f9e02",
    at: "2026-09-18T22:47:00+10:00",
    message: "Long outro, and the mix cleaned up for Tomas",
    parent: "7be03d5a",
    merges: "e90a27c4",
  },
  {
    hash: "e90a27c4",
    at: "2026-08-23T20:15:00+10:00",
    message: "Outro twice as long, kick out early",
    branch: ALT,
    parent: "5d1864bf",
  },
  {
    hash: "5d1864bf",
    at: "2026-08-02T17:40:00+10:00",
    message: "Try ending on the pads alone",
    branch: ALT,
    parent: "7be03d5a",
  },
  {
    hash: "7be03d5a",
    at: "2026-07-19T16:30:00+10:00",
    message: "Sidechain bus, an Fx group and the kick back on top",
    parent: "2a96fc18",
  },
  {
    hash: "2a96fc18",
    at: "2026-06-14T21:05:00+10:00",
    message: "Vocal chops in, and the whole thing up to 128",
    parent: "b3507ed1",
  },
  {
    hash: "b3507ed1",
    at: "2026-05-23T19:10:00+10:00",
    message: "Synth layers, a shimmer return and the first low end",
    parent: "08c4ea6f",
  },
  {
    hash: "08c4ea6f",
    at: "2026-05-09T20:40:00+10:00",
    message: "Drum and bass sketch",
  },
];

export const HALOGEN_COMMITS: BranchGraphCommit[] = LOG.map((commit, i) => ({
  id: LOG.length - i,
  hash: commit.hash,
  message: commit.message,
  kind: "user",
  committedAt: commit.at,
  machineName: HALOGEN_SET.machine,
  machineId: null,
  authorId: null,
  authorName: "Ellis Marr",
  branch: commit.branch ?? "main",
  parentHash: commit.parent ?? null,
  mergeParentHash: commit.merges ?? null,
  saveHash: commit.hash,
  samplesReferenced: 0,
  samplesHeld: 0,
  timeInSet: null,
  saves: [],
}));

const branch = (id: number, name: string): SessionBranch => {
  const commits = HALOGEN_COMMITS.filter((commit) => commit.branch === name);
  return {
    id,
    name,
    headCommitHash: commits[0]!.hash,
    isCurrent: name === "main",
    lastCommitAt: commits[0]!.committedAt,
    lastSaveAt: commits[0]!.committedAt,
    commitCount: commits.length,
    saveCount: commits.length,
  };
};

export const HALOGEN_BRANCHES = [branch(1, "main"), branch(2, ALT)];
