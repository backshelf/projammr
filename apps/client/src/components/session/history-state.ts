import type { CompareOption } from "./CompareControls";
import type { SaveMeta, SessionCommit, SessionSave } from "@workspace/api/api";
import {
  buildCommits,
  commitLabelsBySaveId,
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

export type SessionHistoryLog = {
  known: KnownSave[];
  byId: Map<number, number>;
  branchSaves: SessionSave[];
  logCommits: LogCommit[];
  uncommitted: LogSave[];
  hasCheckpoints: boolean;
  showBranchGraph: boolean;
  compareOptions: CompareOption[];
  rulerCommits: RulerCommit[];
  rulerSaves: RulerSave[];
};

export type SessionCompareSelection = {
  toId: number | undefined;
  fromId: number | undefined;
  toSave: KnownSave | undefined;
  fromSave: KnownSave | undefined;
  beforeMeta: SaveMeta | null;
  toMeta: SaveMeta | null;
  toHasMeta: boolean;
  comparable: boolean;
  /** State refs (`save:<id>`) for lazy deep-diffing `fromSave -> toSave`, or null when not comparable. */
  deepDiffRefs: { from: string; to: string } | null;
  fromRef: string | undefined;
  toRef: string | undefined;
};

export type SessionHistoryView = Omit<SessionHistoryLog, "known" | "byId"> &
  Omit<SessionCompareSelection, "fromRef" | "toRef"> & {
    entries: LogEntry[];
  };

/**
 * Prepares the branch-scoped commit/save logs, compare picker options, and
 * narrow `HistoryRuler` projections without depending on checkpoint folding or
 * compare selection state.
 */
export function buildSessionHistoryLog({
  saves,
  commits,
  allCommits,
  activeBranch,
  branches,
  capabilities,
  format,
}: {
  saves: readonly SessionSave[];
  commits: readonly SessionCommit[];
  allCommits: readonly SessionCommit[];
  activeBranch: SessionBranch | undefined;
  branches: readonly Pick<SessionBranch, "id" | "name">[];
  capabilities: readonly string[] | undefined;
  format: Formatters;
}): SessionHistoryLog {
  // Include saves from all active branches so cross-branch `?from=&to=` diffs resolve.
  const known = knownSaves(saves, [...commits, ...allCommits]);
  const branchSaves = savesForBranch(saves, activeBranch);
  const byId = new Map(known.map((save, index) => [save.id, index]));

  const logCommits = buildCommits({
    commits,
    saves: branchSaves,
    capabilities,
    format,
  });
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
  const commitOfSave = commitLabelsBySaveId([...allCommits, ...commits]);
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
    known,
    byId,
    branchSaves,
    logCommits,
    uncommitted,
    hasCheckpoints,
    showBranchGraph,
    compareOptions,
    rulerCommits,
    rulerSaves,
  };
}

/**
 * Validates and resolves compare endpoints (`fromId` -> `toId`) against a
 * prepared history log, supporting both full-meta and slim (`hasMeta`) saves.
 */
export function resolveSessionCompareSelection({
  known,
  byId,
  toId: requestedToId,
  fromId: requestedFromId,
}: {
  known: readonly KnownSave[];
  byId: ReadonlyMap<number, number>;
  toId: number | undefined;
  fromId: number | undefined;
}): SessionCompareSelection {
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
  const toHasMeta = toSave != null && (toSave.hasMeta ?? toMeta != null);
  const comparable =
    fromSave != null && (fromSave.hasMeta ?? beforeMeta != null);
  const deepDiffRefs =
    comparable && fromSave && toSave
      ? { from: `save:${fromSave.id}`, to: `save:${toSave.id}` }
      : null;

  return {
    toId,
    fromId,
    toSave,
    fromSave,
    beforeMeta,
    toMeta,
    toHasMeta,
    comparable,
    deepDiffRefs,
    fromRef: comparable && fromSave ? `save:${fromSave.id}` : undefined,
    toRef: toSave ? `save:${toSave.id}` : undefined,
  };
}

/**
 * Resolves the pure session history state shared between the standalone
 * history page and the track studio drawer: compare-target validation and
 * fallbacks, branch-scoped commit/save logs, checkpoint folding, compare
 * picker options, and narrow `HistoryRuler` projections.
 *
 * `diffSave` is intentionally left to callers so the server-rendered history
 * page can fetch on-demand wire diffs without hydrating full save metadata.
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
  const {
    known,
    byId,
    branchSaves,
    logCommits,
    uncommitted,
    hasCheckpoints,
    showBranchGraph,
    compareOptions,
    rulerCommits,
    rulerSaves,
  } = buildSessionHistoryLog({
    saves,
    commits,
    allCommits,
    activeBranch,
    branches,
    capabilities,
    format,
  });

  const {
    toId,
    fromId,
    toSave,
    fromSave,
    beforeMeta,
    toMeta,
    toHasMeta,
    comparable,
    deepDiffRefs,
  } = resolveSessionCompareSelection({
    known,
    byId,
    toId: requestedToId,
    fromId: requestedFromId,
  });

  const entries = foldLog(logCommits, showCheckpoints);

  return {
    toId,
    fromId,
    toSave,
    fromSave,
    beforeMeta,
    toMeta,
    toHasMeta,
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
