import type { CompareOption } from "./CompareControls";
import type { SaveMeta, SessionCommit, SessionSave } from "@workspace/api/api";
import {
  buildCommits,
  foldLog,
  knownSaves,
  savesForBranch,
  uncommittedSaves,
  type KnownSave,
  type LogCommit,
  type LogEntry,
  type LogSave,
  type SessionBranch,
} from "@workspace/ui/lib/commit-log";
import type { RulerCommit, RulerSave } from "@workspace/ui/lib/commit-ruler";
import type { Formatters } from "@workspace/ui/lib/formatters";

export type SessionHistoryView = {
  toId: number | undefined;
  fromId: number | undefined;
  toSave: KnownSave | undefined;
  fromSave: KnownSave | undefined;
  beforeMeta: SaveMeta | null;
  toMeta: SaveMeta | null;
  comparable: boolean;
  /** State refs (`save:<id>`) for lazy deep-diffing `fromSave -> toSave`, or null when not comparable. */
  deepDiffRefs: { from: string; to: string } | null;
  branchSaves: SessionSave[];
  logCommits: LogCommit[];
  entries: LogEntry[];
  uncommitted: LogSave[];
  hasCheckpoints: boolean;
  showBranchGraph: boolean;
  compareOptions: CompareOption[];
  rulerCommits: RulerCommit[];
  rulerSaves: RulerSave[];
};

/**
 * Resolves the pure session history state shared between the standalone
 * history page and the track studio drawer: compare-target validation and
 * fallbacks, branch-scoped commit/save logs, checkpoint folding, compare
 * picker options, and narrow `HistoryRuler` projections.
 *
 * `diffSave` is intentionally left to callers so the server-rendered history
 * page does not compute diffs that `SessionSaveDiffCard` runs on the client.
 */
export function resolveSessionHistoryView({
  saves,
  commits,
  allCommits,
  activeBranch,
  branches,
  capabilities,
  toId: requestedToId,
  fromId: requestedFromId,
  showCheckpoints,
  format,
}: {
  saves: readonly SessionSave[];
  commits: readonly SessionCommit[];
  allCommits: readonly SessionCommit[];
  activeBranch: SessionBranch | undefined;
  branches: readonly Pick<SessionBranch, "id" | "name">[];
  capabilities: readonly string[] | undefined;
  toId: number | undefined;
  fromId: number | undefined;
  showCheckpoints: boolean;
  format: Formatters;
}): SessionHistoryView {
  // Include saves from all active branches so cross-branch `?from=&to=` diffs resolve.
  const known = knownSaves(saves, [...commits, ...allCommits]);
  const branchSaves = savesForBranch(saves, activeBranch);
  const byId = new Map(known.map((save, index) => [save.id, index]));

  // An id that names no save of this session that was loaded is dropped
  // rather than trusted, so a stale or hand-edited link degrades to the plain
  // view instead of a broken compare.
  let toId = requestedToId;
  if (toId != null && !byId.has(toId)) toId = undefined;
  let fromId = requestedFromId;
  if (fromId != null && !byId.has(fromId)) fromId = undefined;

  // `to` alone — or a `from` that is not actually older than `to` — falls
  // back to the save right before it, the next entry down in a newest-first
  // list.
  if (toId != null) {
    const toIndex = byId.get(toId)!;
    if (fromId != null && byId.get(fromId)! <= toIndex) fromId = undefined;
    if (fromId == null) fromId = known[toIndex + 1]?.id;
  }

  const toSave = toId != null ? known[byId.get(toId)!] : undefined;
  const fromSave = fromId != null ? known[byId.get(fromId)!] : undefined;

  const beforeMeta = (fromSave?.meta as SaveMeta | null | undefined) ?? null;
  const toMeta = (toSave?.meta as SaveMeta | null | undefined) ?? null;
  const comparable = beforeMeta != null;
  const deepDiffRefs =
    comparable && fromSave && toSave
      ? { from: `save:${fromSave.id}`, to: `save:${toSave.id}` }
      : null;

  const logCommits = buildCommits({
    commits,
    saves: branchSaves,
    capabilities,
    format,
  });
  const entries = foldLog(logCommits, showCheckpoints);
  const uncommitted = uncommittedSaves({
    commits,
    saves: branchSaves,
    branchId: activeBranch?.id,
    capabilities,
    format,
  });
  const hasCheckpoints = logCommits.some(
    (commit) => commit.kind === "checkpoint"
  );
  const showBranchGraph =
    allCommits.length > 0 &&
    (branches.length > 1 ||
      new Set(allCommits.map((commit) => commit.branch)).size > 1);

  // Name each commit's save across all loaded branches so cross-branch pickers stay clear.
  const allLogCommits = buildCommits({
    commits: allCommits,
    saves,
    capabilities,
    format,
  });
  const commitOfSave = new Map(
    [...allLogCommits, ...logCommits].map((commit) => [commit.saveId, commit])
  );
  const compareOptions: CompareOption[] = known.map((save) => {
    const when = format.dateTime(save.fileUpdatedAt);
    const named = commitOfSave.get(save.id);
    const branchTag =
      showBranchGraph && (named?.branch ?? save.branch)
        ? ` (${named?.branch ?? save.branch})`
        : "";
    return {
      id: save.id,
      label: named
        ? `${when} · ${named.message}${branchTag}`
        : `${when}${branchTag}`,
    };
  });

  const rulerCommits: RulerCommit[] = logCommits.map(
    ({
      id,
      kind,
      message,
      authorName,
      machineName,
      committedAt,
      saveId,
      baselineSaveId,
    }) => ({
      id,
      kind,
      message,
      authorName,
      machineName,
      committedAt,
      saveId,
      baselineSaveId,
    })
  );
  const rulerSaves: RulerSave[] = branchSaves.map(
    ({ id, fileUpdatedAt, machineName }) => ({
      id,
      fileUpdatedAt,
      machineName,
    })
  );

  return {
    toId,
    fromId,
    toSave,
    fromSave,
    beforeMeta,
    toMeta,
    comparable,
    deepDiffRefs,
    branchSaves,
    logCommits,
    entries,
    uncommitted,
    hasCheckpoints,
    showBranchGraph,
    compareOptions,
    rulerCommits,
    rulerSaves,
  };
}
