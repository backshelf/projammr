import type {
  GetSession,
  SaveMeta,
  SessionCommit,
  SessionSave,
} from "@workspace/api/api";
import type { SessionBranch } from "@workspace/ui/lib/commit-log";
import { defaultFormatters } from "@workspace/ui/lib/formatters";
import { describe, expect, it } from "bun:test";
import { resolveBranchSessionView } from "./branch-state";

const format = defaultFormatters("UTC");

const meta = (tempo: string, tracksCount: number): SaveMeta =>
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
  tempo: string,
  tracksCount: number,
  machineName = "studio"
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
    meta: meta(tempo, tracksCount),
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

const SESSION = {
  id: 1,
  name: "canopy",
  daw: "ableton",
  dawName: "Ableton Live",
  dawVersion: "Ableton Live 12",
  dawCapabilities: ["tempo", "timeSignature", "key", "structure", "dawVersion"],
  tempo: "128",
  timeSignature: "4/4",
  rootNote: "C",
  scale: "minor",
  tracksCount: 8,
  scenesCount: 4,
  structure: meta("128", 8).structure,
  samples: [],
  localFileUpdatedAt: null,
  localFileMachineName: null,
  currentBranchName: "main",
  updatedAt: "2026-06-10T12:00:00.000Z",
} as unknown as GetSession;

const MAIN_BRANCH: SessionBranch = {
  id: 1,
  name: "main",
  headCommitHash: null,
  isCurrent: true,
  lastCommitAt: "2026-06-10T12:00:00.000Z",
  lastSaveAt: "2026-06-10T12:00:00.000Z",
  commitCount: 1,
  saveCount: 2,
};

const ALT_BRANCH: SessionBranch = {
  id: 2,
  name: "alt",
  headCommitHash: null,
  isCurrent: false,
  lastCommitAt: "2026-06-09T10:00:00.000Z",
  lastSaveAt: "2026-06-09T10:00:00.000Z",
  commitCount: 1,
  saveCount: 2,
};

describe("resolveBranchSessionView", () => {
  it("uses session fields and current-branch saves when viewing the current branch", () => {
    const sMainNew = makeSave(
      4,
      "2026-06-10T12:00:00.000Z",
      1,
      "main",
      "128",
      8
    );
    const sMainOld = makeSave(
      2,
      "2026-06-08T12:00:00.000Z",
      1,
      "main",
      "120",
      6
    );
    const sAltNew = makeSave(
      3,
      "2026-06-09T10:00:00.000Z",
      2,
      "alt",
      "96",
      3,
      "laptop"
    );

    const view = resolveBranchSessionView({
      session: SESSION,
      activeBranch: MAIN_BRANCH,
      saves: [sMainNew, sAltNew, sMainOld],
      branchCommits: [],
      format,
    });

    expect(view.meta.tempo).toBe("128");
    expect(view.meta.tracksCount).toBe(8);
    expect(view.previous?.id).toBe(sMainOld.id);
    expect(view.current?.id).toBe(sMainNew.id);
    expect(view.deepDiffRefs).toEqual({ from: "save:2", to: "save:4" });
    expect(view.branchSaves.map((s) => s.id)).toEqual([
      sMainNew.id,
      sMainOld.id,
    ]);
  });

  it("omits deepDiffRefs when a local rescan is newer than every recorded save", () => {
    const sMainOld = makeSave(
      2,
      "2026-06-08T12:00:00.000Z",
      1,
      "main",
      "120",
      6
    );
    const rescanned = {
      ...SESSION,
      localFileUpdatedAt: "2026-06-11T00:00:00.000Z",
    } as unknown as GetSession;

    const view = resolveBranchSessionView({
      session: rescanned,
      activeBranch: MAIN_BRANCH,
      saves: [sMainOld],
      branchCommits: [],
      format,
    });

    expect(view.previous?.id).toBe(sMainOld.id);
    expect(view.current).toBeUndefined();
    expect(view.deepDiffRefs).toBeNull();
  });

  it("uses the newest save on a non-current branch and diffs against its own predecessor", () => {
    const sMainNew = makeSave(
      4,
      "2026-06-10T12:00:00.000Z",
      1,
      "main",
      "128",
      8
    );
    const sAltNew = makeSave(
      3,
      "2026-06-09T10:00:00.000Z",
      2,
      "alt",
      "96",
      3,
      "laptop"
    );
    const sAltOld = makeSave(
      1,
      "2026-06-07T10:00:00.000Z",
      2,
      "alt",
      "92",
      2,
      "laptop"
    );

    const view = resolveBranchSessionView({
      session: SESSION,
      activeBranch: ALT_BRANCH,
      saves: [sMainNew, sAltNew, sAltOld],
      branchCommits: [],
      format,
    });

    expect(view.meta.tempo).toBe("96");
    expect(view.meta.tracksCount).toBe(3);
    expect(view.machineName).toBe("laptop");
    expect(view.savedAt).toBe("2026-06-09T10:00:00.000Z");
    expect(view.previous?.id).toBe(sAltOld.id);
    expect(view.current?.id).toBe(sAltNew.id);
    expect(view.deepDiffRefs).toEqual({ from: "save:1", to: "save:3" });
  });

  it("falls back to commit saves on a non-current branch and never leaks current-branch structure when empty", () => {
    const sAltFromCommit = makeSave(
      9,
      "2026-06-01T10:00:00.000Z",
      2,
      "alt",
      "110",
      5,
      "laptop"
    );
    const altCommit = {
      id: 90,
      branch: "alt",
      saves: [sAltFromCommit],
    } as unknown as SessionCommit;

    const fromCommit = resolveBranchSessionView({
      session: SESSION,
      activeBranch: ALT_BRANCH,
      saves: [],
      branchCommits: [altCommit],
      format,
    });
    expect(fromCommit.meta.tempo).toBe("110");
    expect(fromCommit.meta.tracksCount).toBe(5);
    expect(fromCommit.current?.id).toBe(sAltFromCommit.id);
    expect(fromCommit.deepDiffRefs).toBeNull();

    const empty = resolveBranchSessionView({
      session: SESSION,
      activeBranch: ALT_BRANCH,
      saves: [],
      branchCommits: [],
      format,
    });
    expect(empty.meta.structure).toBeNull();
    expect(empty.meta.tempo).toBeNull();
  });
});
