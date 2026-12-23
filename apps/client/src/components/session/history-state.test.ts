import type { SaveMeta, SessionCommit, SessionSave } from "@workspace/api/api";
import type { SessionBranch } from "@workspace/ui/lib/commit-log";
import { defaultFormatters } from "@workspace/ui/lib/formatters";
import { describe, expect, it } from "bun:test";
import { resolveSessionHistoryView } from "./history-state";

const format = defaultFormatters("UTC");

const CAPABILITIES = [
  "tempo",
  "timeSignature",
  "key",
  "structure",
  "dawVersion",
];

const makeMeta = (tempo: string, tracksCount: number): SaveMeta =>
  ({
    tempo,
    timeSignature: "4/4",
    rootNote: "C",
    scale: "minor",
    tracksCount,
    scenesCount: 4,
    dawVersion: "Ableton Live 12",
    samplePaths: [],
    structure: {
      tracks: Array.from({ length: tracksCount }, (_, i) => ({
        name: `Track ${i + 1}`,
        kind: "audio",
        color: null,
        devices: [],
      })),
    },
  }) as unknown as SaveMeta;

const makeSave = (
  id: number,
  at: string,
  branchId: number,
  branch: string,
  {
    tempo = "120",
    tracksCount = 4,
    machineName = "studio",
    withMeta = true,
  }: {
    tempo?: string;
    tracksCount?: number;
    machineName?: string | null;
    withMeta?: boolean;
  } = {}
): SessionSave =>
  ({
    id,
    createdAt: at,
    updatedAt: at,
    sessionId: 1,
    projectId: 1,
    fileUpdatedAt: at,
    fingerprint: null,
    machineName,
    machineId: null,
    source: "dit",
    meta: withMeta ? makeMeta(tempo, tracksCount) : null,
    hash: `${id}`.padEnd(64, "a"),
    xmlHash: null,
    tree: null,
    side: null,
    raw: null,
    viewOnly: false,
    unreadable: false,
    contentState: "stored",
    branchId,
    branch,
  }) as SessionSave;

const makeCommit = (
  id: number,
  save: SessionSave,
  {
    kind = "user",
    message = `Commit ${id}`,
    branch = save.branch ?? "main",
    parentHash = null,
    authorName = "Alex",
  }: {
    kind?: SessionCommit["kind"];
    message?: string;
    branch?: string;
    parentHash?: string | null;
    authorName?: string | null;
  } = {}
): SessionCommit =>
  ({
    id,
    hash: `c${id}`.padEnd(64, "b"),
    parentHash,
    saveHash: save.hash,
    message,
    kind,
    branch,
    committedAt: save.fileUpdatedAt,
    machineName: save.machineName,
    authorName,
    saves: [save],
    samplesReferenced: 0,
    samplesHeld: 0,
    timeInSet: null,
  }) as unknown as SessionCommit;

const MAIN_BRANCH: SessionBranch = {
  id: 1,
  name: "main",
  headCommitHash: null,
  isCurrent: true,
  lastCommitAt: "2026-06-10T12:00:00.000Z",
  lastSaveAt: "2026-06-10T12:00:00.000Z",
  commitCount: 2,
  saveCount: 3,
};

const ALT_BRANCH: SessionBranch = {
  id: 2,
  name: "alt",
  headCommitHash: null,
  isCurrent: false,
  lastCommitAt: "2026-06-09T10:00:00.000Z",
  lastSaveAt: "2026-06-09T10:00:00.000Z",
  commitCount: 1,
  saveCount: 1,
};

describe("resolveSessionHistoryView", () => {
  it("drops unknown toId and fromId values cleanly", () => {
    const s2 = makeSave(2, "2026-06-10T12:00:00.000Z", 1, "main");
    const s1 = makeSave(1, "2026-06-08T12:00:00.000Z", 1, "main");

    const view = resolveSessionHistoryView({
      saves: [s2, s1],
      commits: [],
      allCommits: [],
      activeBranch: MAIN_BRANCH,
      branches: [MAIN_BRANCH],
      capabilities: CAPABILITIES,
      toId: 999,
      fromId: 888,
      showCheckpoints: false,
      format,
    });

    expect(view.toId).toBeUndefined();
    expect(view.fromId).toBeUndefined();
    expect(view.toSave).toBeUndefined();
    expect(view.fromSave).toBeUndefined();
    expect(view.beforeMeta).toBeNull();
    expect(view.toMeta).toBeNull();
    expect(view.comparable).toBe(false);
    expect(view.deepDiffRefs).toBeNull();
  });

  it("falls back to the next older save when fromId is missing, equal to, or newer than toId", () => {
    const s3 = makeSave(3, "2026-06-10T12:00:00.000Z", 1, "main", {
      tempo: "128",
    });
    const s2 = makeSave(2, "2026-06-09T12:00:00.000Z", 1, "main", {
      tempo: "124",
    });
    const s1 = makeSave(1, "2026-06-08T12:00:00.000Z", 1, "main", {
      tempo: "120",
    });

    const base = {
      saves: [s3, s2, s1],
      commits: [],
      allCommits: [],
      activeBranch: MAIN_BRANCH,
      branches: [MAIN_BRANCH],
      capabilities: CAPABILITIES,
      showCheckpoints: false,
      format,
    };

    // `to` alone picks the next entry down in the newest-first list.
    const toOnly = resolveSessionHistoryView({
      ...base,
      toId: s2.id,
      fromId: undefined,
    });
    expect(toOnly.toId).toBe(s2.id);
    expect(toOnly.fromId).toBe(s1.id);
    expect(toOnly.comparable).toBe(true);
    expect(toOnly.deepDiffRefs).toEqual({ from: "save:1", to: "save:2" });

    // `from` newer than `to` is discarded and falls back to the save before `to`.
    const newerFrom = resolveSessionHistoryView({
      ...base,
      toId: s2.id,
      fromId: s3.id,
    });
    expect(newerFrom.toId).toBe(s2.id);
    expect(newerFrom.fromId).toBe(s1.id);
    expect(newerFrom.deepDiffRefs).toEqual({ from: "save:1", to: "save:2" });

    // `from` equal to `to` also falls back to the save before `to`.
    const sameFrom = resolveSessionHistoryView({
      ...base,
      toId: s2.id,
      fromId: s2.id,
    });
    expect(sameFrom.fromId).toBe(s1.id);

    // Explicitly choosing an older save skips the fallback.
    const explicitOlder = resolveSessionHistoryView({
      ...base,
      toId: s3.id,
      fromId: s1.id,
    });
    expect(explicitOlder.toId).toBe(s3.id);
    expect(explicitOlder.fromId).toBe(s1.id);
    expect(explicitOlder.deepDiffRefs).toEqual({
      from: "save:1",
      to: "save:3",
    });

    // Oldest save has no predecessor to fall back to.
    const oldest = resolveSessionHistoryView({
      ...base,
      toId: s1.id,
      fromId: undefined,
    });
    expect(oldest.toId).toBe(s1.id);
    expect(oldest.fromId).toBeUndefined();
    expect(oldest.beforeMeta).toBeNull();
    expect(oldest.toMeta?.tempo).toBe("120");
    expect(oldest.comparable).toBe(false);
    expect(oldest.deepDiffRefs).toBeNull();
  });

  it("marks comparable false and omits deepDiffRefs when fromSave lacks meta", () => {
    const s2 = makeSave(2, "2026-06-10T12:00:00.000Z", 1, "main");
    const s1 = makeSave(1, "2026-06-08T12:00:00.000Z", 1, "main", {
      withMeta: false,
    });

    const view = resolveSessionHistoryView({
      saves: [s2, s1],
      commits: [],
      allCommits: [],
      activeBranch: MAIN_BRANCH,
      branches: [MAIN_BRANCH],
      capabilities: CAPABILITIES,
      toId: s2.id,
      fromId: s1.id,
      showCheckpoints: false,
      format,
    });

    expect(view.fromSave?.id).toBe(s1.id);
    expect(view.toSave?.id).toBe(s2.id);
    expect(view.beforeMeta).toBeNull();
    expect(view.toMeta).not.toBeNull();
    expect(view.comparable).toBe(false);
    expect(view.deepDiffRefs).toBeNull();
  });

  it("folds checkpoints when showCheckpoints is false and expands them when true", () => {
    const s3 = makeSave(3, "2026-06-10T12:00:00.000Z", 1, "main");
    const s2 = makeSave(2, "2026-06-09T12:00:00.000Z", 1, "main");
    const s1 = makeSave(1, "2026-06-08T12:00:00.000Z", 1, "main");
    const c1 = makeCommit(10, s1, { message: "Initial" });
    const c2 = makeCommit(20, s2, {
      kind: "checkpoint",
      message: "Auto checkpoint",
      parentHash: c1.hash,
    });
    const c3 = makeCommit(30, s3, {
      message: "Mixdown",
      parentHash: c2.hash,
    });
    const commits = [c3, c2, c1];

    const folded = resolveSessionHistoryView({
      saves: [s3, s2, s1],
      commits,
      allCommits: commits,
      activeBranch: MAIN_BRANCH,
      branches: [MAIN_BRANCH],
      capabilities: CAPABILITIES,
      toId: undefined,
      fromId: undefined,
      showCheckpoints: false,
      format,
    });

    expect(folded.hasCheckpoints).toBe(true);
    expect(folded.entries).toHaveLength(2);
    expect(folded.entries[0]?.kind).toBe("commit");
    if (folded.entries[0]?.kind === "commit") {
      expect(folded.entries[0].commit.id).toBe(c3.id);
      expect(folded.entries[0].checkpoints.map((c) => c.id)).toEqual([c2.id]);
    }

    const expanded = resolveSessionHistoryView({
      saves: [s3, s2, s1],
      commits,
      allCommits: commits,
      activeBranch: MAIN_BRANCH,
      branches: [MAIN_BRANCH],
      capabilities: CAPABILITIES,
      toId: undefined,
      fromId: undefined,
      showCheckpoints: true,
      format,
    });

    expect(expanded.hasCheckpoints).toBe(true);
    expect(expanded.entries.map((e) => e.commit.id)).toEqual([
      c3.id,
      c2.id,
      c1.id,
    ]);
    expect(expanded.entries[1]?.kind).toBe("checkpoint");
  });

  it("detects showBranchGraph and formats compareOptions with and without branch tags", () => {
    const sMain = makeSave(2, "2026-06-10T12:00:00.000Z", 1, "main");
    const sUncommitted = makeSave(3, "2026-06-11T12:00:00.000Z", 1, "main");
    const sAlt = makeSave(1, "2026-06-09T10:00:00.000Z", 2, "alt", {
      machineName: "laptop",
    });
    const cMain = makeCommit(10, sMain, {
      message: "Main bounce",
      branch: "main",
    });
    const cAlt = makeCommit(11, sAlt, {
      message: "Alt sketch",
      branch: "alt",
    });

    // Single branch: no branch graph, no branch tag suffix in compareOptions.
    const singleBranch = resolveSessionHistoryView({
      saves: [sUncommitted, sMain],
      commits: [cMain],
      allCommits: [cMain],
      activeBranch: MAIN_BRANCH,
      branches: [MAIN_BRANCH],
      capabilities: CAPABILITIES,
      toId: undefined,
      fromId: undefined,
      showCheckpoints: false,
      format,
    });

    expect(singleBranch.showBranchGraph).toBe(false);
    expect(singleBranch.compareOptions).toEqual([
      {
        id: sUncommitted.id,
        label: format.dateTime(sUncommitted.fileUpdatedAt),
      },
      {
        id: sMain.id,
        label: `${format.dateTime(sMain.fileUpdatedAt)} · Main bounce`,
      },
    ]);

    // Multiple branches: showBranchGraph is true and compareOptions include `(branch)`.
    const multiBranch = resolveSessionHistoryView({
      saves: [sUncommitted, sMain, sAlt],
      commits: [cMain],
      allCommits: [cMain, cAlt],
      activeBranch: MAIN_BRANCH,
      branches: [MAIN_BRANCH, ALT_BRANCH],
      capabilities: CAPABILITIES,
      toId: sMain.id,
      fromId: sAlt.id,
      showCheckpoints: false,
      format,
    });

    expect(multiBranch.showBranchGraph).toBe(true);
    expect(multiBranch.toId).toBe(sMain.id);
    expect(multiBranch.fromId).toBe(sAlt.id);
    expect(multiBranch.deepDiffRefs).toEqual({ from: "save:1", to: "save:2" });
    expect(multiBranch.compareOptions).toEqual([
      {
        id: sUncommitted.id,
        label: `${format.dateTime(sUncommitted.fileUpdatedAt)} (main)`,
      },
      {
        id: sMain.id,
        label: `${format.dateTime(sMain.fileUpdatedAt)} · Main bounce (main)`,
      },
      {
        id: sAlt.id,
        label: `${format.dateTime(sAlt.fileUpdatedAt)} · Alt sketch (alt)`,
      },
    ]);

    // Multiple branches inferred solely from allCommits even when branches list has 1 entry.
    const multiFromCommits = resolveSessionHistoryView({
      saves: [sMain, sAlt],
      commits: [cMain],
      allCommits: [cMain, cAlt],
      activeBranch: MAIN_BRANCH,
      branches: [MAIN_BRANCH],
      capabilities: CAPABILITIES,
      toId: undefined,
      fromId: undefined,
      showCheckpoints: false,
      format,
    });
    expect(multiFromCommits.showBranchGraph).toBe(true);
  });

  it("projects narrow rulerCommits and rulerSaves without leaking save meta or extra commit fields", () => {
    const s2 = makeSave(2, "2026-06-10T12:00:00.000Z", 1, "main", {
      machineName: "studio",
    });
    const s1 = makeSave(1, "2026-06-08T12:00:00.000Z", 1, "main", {
      machineName: "laptop",
    });
    const sAlt = makeSave(3, "2026-06-09T12:00:00.000Z", 2, "alt", {
      machineName: "other",
    });
    const c1 = makeCommit(10, s1, {
      message: "First",
      authorName: "Alex",
    });
    const c2 = makeCommit(20, s2, {
      message: "Second",
      parentHash: c1.hash,
      authorName: "Sam",
    });

    const view = resolveSessionHistoryView({
      saves: [s2, sAlt, s1],
      commits: [c2, c1],
      allCommits: [c2, c1],
      activeBranch: MAIN_BRANCH,
      branches: [MAIN_BRANCH, ALT_BRANCH],
      capabilities: CAPABILITIES,
      toId: undefined,
      fromId: undefined,
      showCheckpoints: false,
      format,
    });

    expect(view.rulerCommits).toEqual([
      {
        id: c2.id,
        kind: "user",
        message: "Second",
        authorName: "Sam",
        machineName: "studio",
        committedAt: s2.fileUpdatedAt,
        saveId: s2.id,
        baselineSaveId: s1.id,
      },
      {
        id: c1.id,
        kind: "user",
        message: "First",
        authorName: "Alex",
        machineName: "laptop",
        committedAt: s1.fileUpdatedAt,
        saveId: s1.id,
        baselineSaveId: null,
      },
    ]);
    expect(Object.keys(view.rulerCommits[0]!).sort()).toEqual([
      "authorName",
      "baselineSaveId",
      "committedAt",
      "id",
      "kind",
      "machineName",
      "message",
      "saveId",
    ]);

    // Branch-filtered narrow saves: sAlt is excluded and meta is not serialized.
    expect(view.rulerSaves).toEqual([
      {
        id: s2.id,
        fileUpdatedAt: s2.fileUpdatedAt,
        machineName: "studio",
      },
      {
        id: s1.id,
        fileUpdatedAt: s1.fileUpdatedAt,
        machineName: "laptop",
      },
    ]);
    expect(Object.keys(view.rulerSaves[0]!).sort()).toEqual([
      "fileUpdatedAt",
      "id",
      "machineName",
    ]);
  });
});
