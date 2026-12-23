import { latestSaveInfo } from "@/lib/save-before";
import type {
  GetSession,
  SaveMeta,
  SessionCommit,
  SessionSave,
} from "@workspace/api/api";
import { diffSave, type SaveDiff } from "@workspace/session-diff";
import {
  stampOf,
  type SaveStamp,
} from "@workspace/ui/components/session-structure/save-diff-card";
import {
  knownSaves,
  savesForBranch,
  type KnownSave,
  type SessionBranch,
} from "@workspace/ui/lib/commit-log";
import type { Formatters } from "@workspace/ui/lib/formatters";

export type BranchSessionView = {
  /** Metadata for the active branch (rail / overview readouts + structure). */
  meta: SaveMeta;
  savedAt: string | null;
  machineName: string | null;
  previous: KnownSave | undefined;
  /** The newest recorded save matching the displayed structure, when one exists. */
  current: KnownSave | undefined;
  branchSaves: SessionSave[];
  latestSave: SaveDiff;
  latestSaves: {
    before: SaveStamp | null;
    after: SaveStamp;
  };
  /** State refs (`save:<id>`) for lazy deep-diffing `previous -> current`, or null when not comparable. */
  deepDiffRefs: { from: string; to: string } | null;
};

function sessionAsMeta(session: GetSession): SaveMeta {
  return {
    tempo: session.tempo,
    timeSignature: session.timeSignature,
    rootNote: session.rootNote,
    scale: session.scale,
    tracksCount: session.tracksCount,
    scenesCount: session.scenesCount,
    dawVersion: session.dawVersion,
    samplePaths: session.samples?.map((sample) => sample.path) ?? [],
    structure: session.structure,
  };
}

const EMPTY_META: SaveMeta = {
  tempo: null,
  timeSignature: null,
  rootNote: null,
  scale: null,
  tracksCount: null,
  scenesCount: null,
  dawVersion: null,
  samplePaths: [],
  structure: null,
};

/**
 * Resolves the structure, rail metadata, and latest-save diff for the active
 * branch of a session.
 *
 * When viewing the session's current branch (or when no branch is selected),
 * the session row itself is authoritative (capturing local rescans without a
 * new save). When viewing another branch, the newest save on that branch
 * supplies the structure and DAW metadata, diffed against the save before it
 * on the same branch.
 */
export function resolveBranchSessionView({
  session,
  activeBranch,
  saves,
  branchCommits,
  format,
}: {
  session: GetSession;
  activeBranch: SessionBranch | undefined;
  saves: readonly SessionSave[];
  branchCommits: readonly SessionCommit[];
  format: Formatters;
}): BranchSessionView {
  const branchSaves = savesForBranch(saves, activeBranch);
  const viewingCurrentBranch =
    !activeBranch ||
    activeBranch.isCurrent ||
    (session.currentBranchName != null &&
      activeBranch.name === session.currentBranchName);

  if (viewingCurrentBranch) {
    const meta = sessionAsMeta(session);
    const { savedAt, machineName, previous } = latestSaveInfo(
      session,
      branchSaves
    );
    const current =
      savedAt != null
        ? branchSaves.find(
            (save) => Date.parse(save.fileUpdatedAt) === Date.parse(savedAt)
          )
        : undefined;
    const comparable = previous?.meta != null;
    const deepDiffRefs =
      comparable && current != null && current.id !== previous.id
        ? { from: `save:${previous.id}`, to: `save:${current.id}` }
        : null;
    return {
      meta,
      savedAt,
      machineName,
      previous,
      current,
      branchSaves,
      latestSave: diffSave(
        comparable ? (previous.meta ?? null) : null,
        meta,
        session.dawCapabilities,
        format
      ),
      latestSaves: {
        before: comparable ? stampOf(previous) : null,
        after: {
          at: savedAt ?? session.updatedAt,
          machine: machineName,
        },
      },
      deepDiffRefs,
    };
  }

  // Non-current branch: read newest save from branch saves + branch commits.
  const branchKnown = knownSaves(branchSaves, branchCommits).filter(
    (save) =>
      save.branchId === activeBranch.id || save.branch === activeBranch.name
  );
  const headSave = branchKnown[0];
  const previous = branchKnown[1];
  const meta: SaveMeta = headSave?.meta
    ? (headSave.meta as SaveMeta)
    : EMPTY_META;
  const savedAt = headSave?.fileUpdatedAt ?? activeBranch.lastSaveAt ?? null;
  const machineName = headSave?.machineName ?? null;
  const comparable = previous?.meta != null;
  const deepDiffRefs =
    comparable && headSave != null && headSave.id !== previous.id
      ? { from: `save:${previous.id}`, to: `save:${headSave.id}` }
      : null;

  return {
    meta,
    savedAt,
    machineName,
    previous,
    current: headSave,
    branchSaves,
    latestSave: diffSave(
      comparable ? (previous.meta ?? null) : null,
      meta,
      session.dawCapabilities,
      format
    ),
    latestSaves: {
      before: comparable ? stampOf(previous) : null,
      after: {
        at: savedAt ?? session.updatedAt,
        machine: machineName,
      },
    },
    deepDiffRefs,
  };
}
