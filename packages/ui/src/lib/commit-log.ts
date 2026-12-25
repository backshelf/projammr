import type { SessionCommit, SessionSave } from "@workspace/api/api";
import { diffSaves, type DiffChip } from "@workspace/session-diff";
import type { Formatters } from "@workspace/ui/lib/formatters";
import { pluralizeCount } from "@workspace/session-diff/format";

/**
 * The commit log's model: a session's dit commits as rows of the history page
 * and the session page's History section. Pure, so the folding and the
 * comparison addresses can be checked without a DOM; the chips are computed
 * here, so a save's `meta` never has to reach the client.
 */

/** One save embedded inside a commit (same shape as `SessionSave` without the optional `branch` name). */
export type CommitSave = SessionCommit["saves"][number];

/** A save from either `/sessions/:id/saves` or a commit's covered saves, with optional branch name. */
export type KnownSave = CommitSave & { branch?: string | null };

/** One save of a session as a log row draws it. */
export type LogSave = {
  id: number;
  fileUpdatedAt: string;
  machineName: string | null;
  source: SessionSave["source"];
  /** Whether the hub still holds the save's set: `pruned` once retention dropped it. */
  contentState: SessionSave["contentState"];
  /** Against the save before it on its branch; empty when that is not known. */
  chips: DiffChip[];
  /** The save before it on its branch, the `from` of its compare; null for the first. */
  previousId: number | null;
};

export type LogCommit = {
  id: number;
  hash: string;
  /** dit's eight hex characters. */
  shortId: string;
  message: string;
  kind: SessionCommit["kind"];
  /** The branch the commit is on. */
  branch: string;
  committedAt: string;
  machineName: string | null;
  authorName: string | null;
  /** The save the commit names as its own. */
  saveId: number;
  /** The previous commit's own save: the `from` of the commit's compare; null for the first. */
  baselineSaveId: number | null;
  /** The commit's difference from the previous commit's own save. */
  chips: DiffChip[];
  /** Whether `chips` could be worked out: false when the baseline lies beyond what was loaded. */
  chipsKnown: boolean;
  /** The saves the commit covers, newest first. */
  saves: LogSave[];
  samplesReferenced: number;
  samplesHeld: number;
  /** Seconds in the set over the commit's span; null when no time was counted for it. */
  timeInSet: number | null;
};

/** What a log row stands for: a named commit with the checkpoints folded under it, or a checkpoint on its own. */
export type LogEntry =
  | { kind: "commit"; commit: LogCommit; checkpoints: LogCommit[] }
  | { kind: "checkpoint"; commit: LogCommit };

/** One active branch of a session, as `GET /sessions/:id/branches` answers it. */
export type SessionBranch = {
  id: number;
  name: string;
  headCommitHash: string | null;
  isCurrent: boolean;
  lastCommitAt: string | null;
  lastSaveAt: string | null;
  commitCount: number;
  saveCount: number;
};

/** How many commits the log loads at first, and the most "Older commits" ever loads. */
export const FIRST_COMMITS = 30;
export const MOST_COMMITS = 500;

/**
 * Resolves the active branch name for a session view: explicit URL `?branch=`
 * when present (and active when `branches` is loaded), else the session's
 * current branch, else the first active branch, else `"main"`.
 */
export function resolveBranchName({
  requested,
  currentBranchName,
  branches = [],
}: {
  requested?: string | null;
  currentBranchName?: string | null;
  branches?: readonly Pick<SessionBranch, "name" | "isCurrent">[];
}): string {
  const trimmed = requested?.trim() || null;
  if (branches.length > 0) {
    if (trimmed && branches.some((branch) => branch.name === trimmed)) {
      return trimmed;
    }
    if (
      currentBranchName &&
      branches.some((branch) => branch.name === currentBranchName)
    ) {
      return currentBranchName;
    }
    return (
      branches.find((branch) => branch.isCurrent)?.name ?? branches[0]!.name
    );
  }
  return trimmed ?? currentBranchName ?? "main";
}

/**
 * Filters a session's saves to those belonging to `branch`, keeping pre-dit
 * branchless saves only on the current/default branch when `branch` is set.
 */
export function savesForBranch<T extends KnownSave>(
  saves: readonly T[],
  branch: Pick<SessionBranch, "id" | "isCurrent" | "name"> | undefined
): T[] {
  if (!branch) return [...saves];
  return saves.filter(
    (save) =>
      save.branchId === branch.id ||
      save.branch === branch.name ||
      (save.branchId == null &&
        save.branch == null &&
        (branch.isCurrent || branch.name === "main"))
  );
}

function splitHref(href: string): {
  path: string;
  query: string;
  hash: string;
} {
  const hashIndex = href.indexOf("#");
  const beforeHash = hashIndex === -1 ? href : href.slice(0, hashIndex);
  const hash = hashIndex === -1 ? "" : href.slice(hashIndex);
  const queryIndex = beforeHash.indexOf("?");
  const path = queryIndex === -1 ? beforeHash : beforeHash.slice(0, queryIndex);
  const query = queryIndex === -1 ? "" : beforeHash.slice(queryIndex + 1);
  return { path, query, hash };
}

function joinHref(path: string, params: URLSearchParams, hash: string): string {
  const rest = params.toString();
  return `${rest ? `${path}?${rest}` : path}${hash}`;
}

/** Sets or drops `?branch=` on `href` while keeping other query parameters and any `#hash`. */
export function withBranchHref(href: string, branch: string | null): string {
  const { path, query, hash } = splitHref(href);
  const params = new URLSearchParams(query);
  const trimmed = branch?.trim() || null;
  if (trimmed) params.set("branch", trimmed);
  else params.delete("branch");
  return joinHref(path, params, hash);
}

/** Commit messages nobody wrote: what bringing a set into dit leaves behind. */
const AUTOMATIC_MESSAGES: ReadonlySet<string> = new Set([
  "Brought into dit",
  "Initial commit",
]);

/** Whether a person wrote the message, rather than dit leaving it. */
export const isWrittenMessage = (message: string): boolean =>
  message.trim() !== "" && !AUTOMATIC_MESSAGES.has(message);

/**
 * The saves a set was brought in with, when a commit stands for them: the
 * branch's first commit, with no message of the reader's own, over several
 * saves. Their dates are the set's story, where the commit's own is only the
 * day it was brought in. Null for any other commit.
 */
export function broughtIn(
  commit: LogCommit
): { count: number; first: string; last: string } | null {
  const { saves, baselineSaveId, chipsKnown, message } = commit;
  if (baselineSaveId != null || !chipsKnown) return null;
  if (saves.length < 2 || isWrittenMessage(message)) return null;
  return {
    count: saves.length,
    first: saves.at(-1)!.fileUpdatedAt,
    last: saves[0]!.fileUpdatedAt,
  };
}

/** The DOM id a commit's row carries, so the ruler can scroll the log to it. */
export const commitRowId = (commitId: number) => `commit-${commitId}`;

/** The DOM id a save's row carries. */
export const saveRowId = (saveId: number) => `save-${saveId}`;

export const shortId = (hash: string) => hash.slice(0, 8);

/** The command that brings a commit back as a new branch, as dit checks one out. */
export const ditCheckoutCommand = (hash: string) =>
  `dit checkout ${shortId(hash)} -b restore-${shortId(hash)}`;

/**
 * `historyHref` with two saves compared: `to` is the save the row stands for
 * and `from` the one before it, or just `to` when there is none (the page then
 * compares it with nothing). `historyHref` is the page's address as it is
 * shown, so any query it carries (`commits`, `checkpoints`) stays.
 */
export function compareHref(
  historyHref: string,
  fromId: number | null,
  toId: number
): string {
  return withCompare(historyHref, { fromId, toId });
}

/** `historyHref` with no comparison: `from` and `to` dropped, the rest kept. */
export function clearCompareHref(historyHref: string): string {
  return withCompare(historyHref, null);
}

function withCompare(
  historyHref: string,
  compare: { fromId: number | null; toId: number } | null
): string {
  const { path, query, hash } = splitHref(historyHref);
  const params = new URLSearchParams(query);
  params.delete("from");
  params.delete("to");
  if (compare) {
    if (compare.fromId != null) params.set("from", String(compare.fromId));
    params.set("to", String(compare.toId));
  }
  return joinHref(path, params, hash);
}

type TimeComparable = Pick<KnownSave, "fileUpdatedAt" | "id">;
type TimeComparator = (a: TimeComparable, b: TimeComparable) => number;
type BranchPredecessors = Map<number, Map<number, KnownSave | undefined>>;

function cachedTimestampMs(iso: string, cache: Map<string, number>): number {
  const cached = cache.get(iso);
  if (cached !== undefined) return cached;
  const parsed = Date.parse(iso);
  const ms = Number.isNaN(parsed) ? 0 : parsed;
  cache.set(iso, ms);
  return ms;
}

/**
 * Chronological comparator backed by a per-call parsed-timestamp cache.
 * Orders by epoch ms (malformed timestamps as 0), then ISO string, then id.
 */
function createTimeComparator(
  cache: Map<string, number> = new Map()
): TimeComparator {
  return (a, b) => {
    const diff =
      cachedTimestampMs(a.fileUpdatedAt, cache) -
      cachedTimestampMs(b.fileUpdatedAt, cache);
    if (diff !== 0) return diff;
    if (a.fileUpdatedAt !== b.fileUpdatedAt) {
      return a.fileUpdatedAt < b.fileUpdatedAt ? -1 : 1;
    }
    return a.id - b.id;
  };
}

/**
 * Saves grouped by branch (branchless saves recorded before dit under `0`),
 * indexed as `branchKey -> saveId -> preceding save` in chronological order.
 */
function byBranch(
  saves: Iterable<KnownSave>,
  compareTime: TimeComparator
): BranchPredecessors {
  const groups = new Map<number, KnownSave[]>();
  for (const save of saves) {
    const key = save.branchId ?? 0;
    const group = groups.get(key);
    if (group) group.push(save);
    else groups.set(key, [save]);
  }
  const predecessors: BranchPredecessors = new Map();
  for (const [branchKey, group] of groups) {
    group.sort(compareTime);
    const prevBySaveId = new Map<number, KnownSave | undefined>();
    for (let i = 0; i < group.length; i++) {
      prevBySaveId.set(group[i]!.id, i > 0 ? group[i - 1] : undefined);
    }
    predecessors.set(branchKey, prevBySaveId);
  }
  return predecessors;
}

/** The save before `save` on its branch, when `branches` holds it. */
function previousOn(
  branches: ReadonlyMap<number, ReadonlyMap<number, KnownSave | undefined>>,
  save: KnownSave
): KnownSave | undefined {
  return branches.get(save.branchId ?? 0)?.get(save.id);
}

/** A save as a log row draws it, worded against the save before it. */
function toLogSave(
  save: KnownSave,
  previous: KnownSave | undefined,
  capabilities: readonly string[] | undefined,
  format: Formatters | undefined
): LogSave {
  return {
    id: save.id,
    fileUpdatedAt: save.fileUpdatedAt,
    machineName: save.machineName,
    source: save.source,
    contentState: save.contentState,
    previousId:
      save.previousId !== undefined ? save.previousId : (previous?.id ?? null),
    chips:
      save.chips !== undefined
        ? save.chips
        : save.meta
          ? diffSaves(previous?.meta ?? null, save.meta, capabilities, format)
          : [],
  };
}

/** Maps each commit's own save id to its message and branch without computing diffs. */
export function commitLabelsBySaveId(
  commits: readonly SessionCommit[]
): Map<number, { message: string; branch: string }> {
  const compareTime = createTimeComparator();
  const bySave = new Map<number, { message: string; branch: string }>();
  for (const commit of commits) {
    if (commit.saves.length === 0) continue;
    const covered = [...commit.saves].sort(compareTime);
    const own =
      covered.findLast((save) => save.hash === commit.saveHash) ??
      covered.at(-1);
    if (own) {
      bySave.set(own.id, { message: commit.message, branch: commit.branch });
    }
  }
  return bySave;
}

/** Deduplicates loaded saves across `saves` and `commits` without sorting. */
function collectKnownSaves(
  saves: readonly KnownSave[],
  commits: readonly SessionCommit[]
): IterableIterator<KnownSave> {
  const known = new Map<number, KnownSave>();
  for (const commit of commits) {
    for (const save of commit.saves) {
      known.set(save.id, { ...save, branch: commit.branch });
    }
  }
  for (const save of saves) {
    const existing = known.get(save.id);
    known.set(save.id, {
      ...save,
      branch: save.branch ?? existing?.branch ?? null,
    });
  }
  return known.values();
}

/**
 * Every save of the session that was loaded, once each, newest first: the
 * `saves` list and the saves the loaded commits cover (a commit older than the
 * list reaches still brings its own).
 */
export function knownSaves(
  saves: readonly KnownSave[],
  commits: readonly SessionCommit[]
): KnownSave[] {
  const compareTime = createTimeComparator();
  return [...collectKnownSaves(saves, commits)].sort((a, b) =>
    compareTime(b, a)
  );
}

/**
 * Commits (newest first, as `GET /sessions/:id/commits` answers them) as log
 * commits, each worded against the one before it. `saves` are further saves
 * of the session (the history page's whole list): a commit's baseline is
 * found among them and the saves the commits cover, and one that lies beyond
 * both leaves its chips unknown rather than wrong.
 */
export function buildCommits({
  commits,
  saves = [],
  capabilities,
  format,
}: {
  commits: readonly SessionCommit[];
  saves?: readonly KnownSave[];
  capabilities?: readonly string[];
  format?: Formatters;
}): LogCommit[] {
  const compareTime = createTimeComparator();
  const needsBaselineLookup = commits.some(
    (commit) =>
      commit.chips === undefined ||
      commit.chipsKnown === undefined ||
      commit.baselineSaveId === undefined ||
      commit.saves.some(
        (save) => save.chips === undefined || save.previousId === undefined
      )
  );
  const branches = needsBaselineLookup
    ? byBranch(collectKnownSaves(saves, commits), compareTime)
    : undefined;

  return commits.flatMap((commit): LogCommit[] => {
    const covered = [...commit.saves].sort(compareTime);
    const first = covered[0];
    const own =
      covered.findLast((save) => save.hash === commit.saveHash) ??
      covered.at(-1);
    // A commit covers at least its own save; one answered without any has no
    // save to place or compare, so it has no row.
    if (!first || !own) return [];

    const hasPrecomputedCommit =
      commit.chips !== undefined &&
      commit.chipsKnown !== undefined &&
      commit.baselineSaveId !== undefined;
    const baseline =
      hasPrecomputedCommit || !branches
        ? undefined
        : previousOn(branches, first);
    const baselineSaveId = hasPrecomputedCommit
      ? commit.baselineSaveId!
      : (baseline?.id ?? null);
    const chipsKnown = hasPrecomputedCommit
      ? commit.chipsKnown!
      : baseline != null || commit.parentHash == null;
    const chips = hasPrecomputedCommit
      ? commit.chips!
      : own.meta && chipsKnown
        ? diffSaves(baseline?.meta ?? null, own.meta, capabilities, format)
        : [];

    return [
      {
        id: commit.id,
        hash: commit.hash,
        shortId: shortId(commit.hash),
        message: commit.message,
        kind: commit.kind,
        branch: commit.branch,
        committedAt: commit.committedAt,
        machineName: commit.machineName,
        authorName: commit.authorName,
        saveId: own.id,
        baselineSaveId,
        chips,
        chipsKnown,
        saves: covered
          .map((save) =>
            toLogSave(
              save,
              branches ? previousOn(branches, save) : undefined,
              capabilities,
              format
            )
          )
          .reverse(),
        samplesReferenced: commit.samplesReferenced,
        samplesHeld: commit.samplesHeld,
        timeInSet: commit.timeInSet,
      },
    ];
  });
}

/**
 * The saves no commit covers, as log saves: those of the saves list that come
 * after the newest commit's own save on its branch (or with no branch, as saves recorded before dit), and
 * every save when there is no commit at all. Newest first.
 */
export function uncommittedSaves({
  commits,
  saves,
  branchId,
  capabilities,
  format,
}: {
  commits: readonly SessionCommit[];
  saves: readonly KnownSave[];
  /** Restricts uncommitted saves to one branch when viewing a specific branch. */
  branchId?: number | null;
  capabilities?: readonly string[];
  format?: Formatters;
}): LogSave[] {
  const newest = commits[0];
  const covered = new Set(
    commits.flatMap((commit) => commit.saves.map((save) => save.id))
  );
  const ownNewest = newest?.saves.findLast(
    (save) => save.hash === newest.saveHash
  );
  const targetBranchId = branchId ?? ownNewest?.branchId ?? null;
  const compareTime = createTimeComparator();
  const filtered = saves.filter((save) => {
    if (covered.has(save.id)) return false;
    if (
      branchId != null &&
      save.branchId != null &&
      save.branchId !== branchId
    ) {
      return false;
    }
    if (ownNewest == null) return true;
    return (
      (save.branchId == null || save.branchId === targetBranchId) &&
      compareTime(save, ownNewest) > 0
    );
  });
  const needsPreviousLookup = filtered.some(
    (save) => save.chips === undefined || save.previousId === undefined
  );
  const branches = needsPreviousLookup
    ? byBranch(collectKnownSaves(saves, commits), compareTime)
    : undefined;

  return filtered
    .map((save) =>
      toLogSave(
        save,
        branches ? previousOn(branches, save) : undefined,
        capabilities,
        format
      )
    )
    .sort((a, b) => compareTime(b, a));
}

/**
 * The log's rows. Checkpoints fold under the next named commit (the newer
 * one), so a run of them reads as part of the commit that followed; those
 * newer than the newest named commit have none to fold under and stay as rows
 * of their own, as every checkpoint does when `showCheckpoints` is on.
 * `commits` and the result are newest first.
 */
export function foldLog(
  commits: readonly LogCommit[],
  showCheckpoints: boolean
): LogEntry[] {
  if (showCheckpoints) {
    return commits.map((commit) =>
      commit.kind === "checkpoint"
        ? { kind: "checkpoint", commit }
        : { kind: "commit", commit, checkpoints: [] }
    );
  }

  const entries: LogEntry[] = [];
  let pending: LogCommit[] = [];
  // Oldest first, so each checkpoint is waiting when its named commit arrives.
  for (const commit of [...commits].reverse()) {
    if (commit.kind === "checkpoint") {
      pending.push(commit);
    } else {
      entries.push({ kind: "commit", commit, checkpoints: pending.reverse() });
      pending = [];
    }
  }
  // Whatever is left is newer than every named commit, still oldest first.
  const quiet = pending
    .reverse()
    .map((commit): LogEntry => ({ kind: "checkpoint", commit }));
  return [...quiet, ...entries.reverse()];
}

/** How many saves a row folds: its own and those of the checkpoints beneath it. */
export const foldedSaveCount = (entry: LogEntry): number =>
  entry.commit.saves.length +
  (entry.kind === "commit"
    ? entry.checkpoints.reduce((sum, commit) => sum + commit.saves.length, 0)
    : 0);

/**
 * The time a row stands for: its own and that of the checkpoints beneath it,
 * since a named row covers everything since the previous named commit. Null
 * when none of them has a time.
 */
export function foldedTimeInSet(entry: LogEntry): number | null {
  const times = [
    entry.commit,
    ...(entry.kind === "commit" ? entry.checkpoints : []),
  ].flatMap((commit) => (commit.timeInSet == null ? [] : [commit.timeInSet]));
  return times.length === 0 ? null : times.reduce((sum, t) => sum + t, 0);
}

/** "3 saves" or "2 checkpoints · 14 saves"; null when the row folds nothing. */
export function foldLabel(entry: LogEntry): string | null {
  const saves = foldedSaveCount(entry);
  if (saves === 0) return null;
  const count = pluralizeCount(saves, "save");
  return entry.kind === "commit" && entry.checkpoints.length > 0
    ? `${pluralizeCount(entry.checkpoints.length, "checkpoint")} · ${count}`
    : count;
}
