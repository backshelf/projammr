import type { SessionCommit, SessionSave } from "@workspace/api/api";
import { describe, expect, it } from "bun:test";
import {
  buildCommits,
  clearCompareHref,
  commitLabelsBySaveId,
  compareHref,
  ditCheckoutCommand,
  foldedTimeInSet,
  foldLabel,
  knownSaves,
  foldLog,
  resolveBranchName,
  savesForBranch,
  uncommittedSaves,
  withBranchHref,
  type LogCommit,
} from "./commit-log";

const T0 = Date.UTC(2026, 5, 1);
const MINUTE = 60_000;
const hash = (label: string) => label.padEnd(64, "0");

const meta = (tempo: string) =>
  ({
    tempo,
    timeSignature: "4/4",
    rootNote: null,
    scale: null,
    tracksCount: 1,
    scenesCount: 0,
    dawVersion: null,
    structure: null,
    samplePaths: null,
  }) as NonNullable<SessionSave["meta"]>;

let nextId = 1;
const save = (
  label: string,
  minute: number,
  tempo = "120",
  extra: Partial<SessionSave> = {}
): SessionSave =>
  ({
    id: nextId++,
    hash: hash(label),
    fileUpdatedAt: new Date(T0 + minute * MINUTE).toISOString(),
    machineName: "studio",
    source: "dit",
    contentState: "stored",
    branchId: 1,
    meta: meta(tempo),
    ...extra,
  }) as SessionSave;

const commit = (
  label: string,
  covered: SessionSave[],
  parent: SessionCommit | null,
  extra: Partial<SessionCommit> = {}
): SessionCommit =>
  ({
    id: nextId++,
    hash: hash(`c-${label}`),
    message: label,
    kind: "user",
    committedAt: covered.at(-1)!.fileUpdatedAt,
    machineName: "studio",
    authorId: "u1",
    authorName: "Alex",
    branch: "main",
    parentHash: parent?.hash ?? null,
    saveHash: covered.at(-1)!.hash,
    samplesReferenced: 0,
    samplesHeld: 0,
    timeInSet: null,
    saves: covered,
    ...extra,
  }) as SessionCommit;

function history() {
  const [s1, s2, s3, s4, s5, s6] = [
    save("s1", 0, "120"),
    save("s2", 5, "121"),
    save("s3", 10, "122"),
    save("s4", 15, "123"),
    save("s5", 20, "124"),
    save("s6", 25, "125"),
  ];
  const first = commit("first", [s1], null);
  const cp1 = commit("cp1", [s2], first, { kind: "checkpoint" });
  const cp2 = commit("cp2", [s3, s4], cp1, { kind: "checkpoint" });
  const second = commit("second", [s5], cp2);
  const cp3 = commit("cp3", [s6], second, { kind: "checkpoint" });
  return {
    saves: [s1, s2, s3, s4, s5, s6],
    commits: [cp3, second, cp2, cp1, first],
    s: { s1, s2, s3, s4, s5, s6 },
    c: { first, cp1, cp2, second, cp3 },
  };
}

describe("commit-log", () => {
  it("buildCommits diffs commits and covered saves against baselines, handles missing baselines, and skips empty commits", () => {
    const { commits, saves, c, s } = history();
    const built = buildCommits({ commits });

    const second = built.find((x) => x.id === c.second.id)!;
    expect(second.saveId).toBe(s.s5.id);
    expect(second.baselineSaveId).toBe(s.s4.id);
    expect(second.chips.map((chip) => chip.label)).toEqual(["tempo 123 → 124"]);

    const first = built.find((x) => x.id === c.first.id)!;
    expect(first.baselineSaveId).toBeNull();
    expect(first.chips.map((chip) => chip.label)).toEqual(["First save seen"]);

    const cp2 = built.find((x) => x.id === c.cp2.id)!;
    expect(cp2.saves.map((x) => [x.id, x.chips[0]?.label])).toEqual([
      [s.s4.id, "tempo 122 → 123"],
      [s.s3.id, "tempo 121 → 122"],
    ]);

    const truncated = buildCommits({ commits: commits.slice(0, 2) });
    expect(truncated.find((x) => x.id === c.second.id)).toMatchObject({
      chipsKnown: false,
      chips: [],
      baselineSaveId: null,
    });
    expect(
      buildCommits({ commits: commits.slice(0, 2), saves }).find(
        (x) => x.id === c.second.id
      )!.chipsKnown
    ).toBe(true);

    const empty = { ...c.cp3, saves: [] } as SessionCommit;
    expect(
      buildCommits({ commits: [empty, ...commits.slice(1)] }).map((x) => x.id)
    ).not.toContain(c.cp3.id);
  });

  it("knownSaves deduplicates and orders saves newest-first across saves and commits", () => {
    const { commits, saves, s } = history();
    expect(knownSaves([s.s5, s.s6], commits).map((x) => x.id)).toEqual(
      [s.s6, s.s5, s.s4, s.s3, s.s2, s.s1].map((x) => x.id)
    );
    expect(knownSaves(saves, [])).toHaveLength(saves.length);
  });

  it("foldLog folds checkpoints under named commits, formats labels, and expands when requested", () => {
    const all: LogCommit[] = buildCommits({ commits: history().commits });
    const folded = foldLog(all, false);
    expect(folded.map((e) => [e.kind, e.commit.message])).toEqual([
      ["checkpoint", "cp3"],
      ["commit", "second"],
      ["commit", "first"],
    ]);
    expect(
      folded[1]!.kind === "commit" &&
        folded[1]!.checkpoints.map((c) => c.message)
    ).toEqual(["cp2", "cp1"]);
    expect(folded.map(foldLabel)).toEqual([
      "1 save",
      "2 checkpoints · 4 saves",
      "1 save",
    ]);

    expect(foldLog(all, true).map((e) => e.commit.message)).toEqual([
      "cp3",
      "second",
      "cp2",
      "cp1",
      "first",
    ]);

    const onlyCheckpoints = all.filter((c) => c.kind === "checkpoint");
    expect(
      foldLog(onlyCheckpoints, false).map((e) => [e.kind, e.commit.message])
    ).toEqual([
      ["checkpoint", "cp3"],
      ["checkpoint", "cp2"],
      ["checkpoint", "cp1"],
    ]);
  });

  it("foldedTimeInSet sums non-null times across a commit and its folded checkpoints", () => {
    const timed = (times: (number | null)[]) =>
      foldLog(
        buildCommits({
          commits: history().commits.map((c, i) => ({
            ...c,
            timeInSet: times[i] ?? null,
          })),
        }),
        false
      ).map(foldedTimeInSet);

    expect(timed([60, 600, 120, 30, 900])).toEqual([60, 750, 900]);
    expect(timed([])).toEqual([null, null, null]);
    expect(timed([null, 600, null, 30, null])).toEqual([null, 630, null]);
  });

  it("builds and clears compare URLs without losing other query params, and formats dit checkout", () => {
    expect(compareHref("/project/1/session/2/history", 10, 14)).toBe(
      "/project/1/session/2/history?from=10&to=14"
    );
    expect(compareHref("/project/1/session/2/history", null, 14)).toBe(
      "/project/1/session/2/history?to=14"
    );
    expect(
      compareHref(
        "/project/1/session/2/history?commits=500&checkpoints=1&from=3&to=4",
        10,
        14
      )
    ).toBe(
      "/project/1/session/2/history?commits=500&checkpoints=1&from=10&to=14"
    );
    expect(
      clearCompareHref("/project/1/session/2/history?checkpoints=1&from=3&to=4")
    ).toBe("/project/1/session/2/history?checkpoints=1");
    expect(clearCompareHref("/project/1/session/2/history?to=4")).toBe(
      "/project/1/session/2/history"
    );
    expect(ditCheckoutCommand("a1b2c3d4e5f60000")).toBe(
      "dit checkout a1b2c3d4 -b restore-a1b2c3d4"
    );
  });

  it("uncommittedSaves returns saves newer than the latest commit, or all saves if none committed", () => {
    const s1 = save("u1", 0, "120");
    const s2 = save("u2", 5, "121");
    const s3 = save("u3", 10, "122");
    const only = commit("only", [s1], null);

    const rows = uncommittedSaves({ commits: [only], saves: [s1, s2, s3] });
    expect(rows.map((r) => r.id)).toEqual([s3.id, s2.id]);
    expect(rows[1]!.previousId).toBe(s1.id);
    expect(
      uncommittedSaves({ commits: [], saves: [s1, s2] }).map((r) => r.id)
    ).toEqual([s2.id, s1.id]);

    const otherBranch = save("u-other", 12, "123", { branchId: 2 });
    expect(
      uncommittedSaves({
        commits: [],
        saves: [s1, otherBranch],
        branchId: 2,
      }).map((r) => r.id)
    ).toEqual([otherBranch.id]);

    // Legacy branchless saves (branchId == null) remain visible when viewing a named branch.
    const branchless = save("u-legacy", 15, "124", {
      branchId: null as unknown as number,
    });
    expect(
      uncommittedSaves({
        commits: [],
        saves: [s1, otherBranch, branchless],
        branchId: 2,
      }).map((r) => r.id)
    ).toEqual([branchless.id, otherBranch.id]);
  });

  it("preserves #hash fragments in branch and compare URL helpers and sorts mixed-precision ISO timestamps chronologically", () => {
    expect(withBranchHref("/project/1/history#commit-9", "alt")).toBe(
      "/project/1/history?branch=alt#commit-9"
    );
    expect(withBranchHref("/project/1/history?branch=alt#commit-9", null)).toBe(
      "/project/1/history#commit-9"
    );
    expect(compareHref("/project/1/history?branch=alt#commit-9", 1, 2)).toBe(
      "/project/1/history?branch=alt&from=1&to=2#commit-9"
    );
    expect(
      clearCompareHref("/project/1/history?branch=alt&from=1&to=2#commit-9")
    ).toBe("/project/1/history?branch=alt#commit-9");

    // Mixed fractional-second widths & timezone offsets sort by epoch ms, not string order.
    const earlier = save("iso-earlier", 0, "120", {
      fileUpdatedAt: "2026-06-01T10:00:00.123Z",
    });
    const later = save("iso-later", 0, "121", {
      fileUpdatedAt: "2026-06-01T10:00:00.5Z",
    });
    const offsetEarlier = save("iso-offset", 0, "119", {
      fileUpdatedAt: "2026-06-01T11:59:59+02:00",
    });
    expect(
      uncommittedSaves({
        commits: [],
        saves: [earlier, later, offsetEarlier],
      }).map((r) => r.id)
    ).toEqual([later.id, earlier.id, offsetEarlier.id]);
  });

  it("resolveBranchName prefers active URL branch, then currentBranchName, then isCurrent, falling back to main", () => {
    const branches = [
      { name: "main", isCurrent: false },
      { name: "alt", isCurrent: true },
    ];
    expect(
      resolveBranchName({
        requested: "main",
        currentBranchName: "alt",
        branches,
      })
    ).toBe("main");
    expect(
      resolveBranchName({
        requested: "deleted",
        currentBranchName: "alt",
        branches,
      })
    ).toBe("alt");
    expect(
      resolveBranchName({
        requested: null,
        currentBranchName: null,
        branches,
      })
    ).toBe("alt");
    expect(
      resolveBranchName({
        requested: null,
        currentBranchName: "strings",
        branches: [],
      })
    ).toBe("strings");
    expect(
      resolveBranchName({
        requested: null,
        currentBranchName: null,
        branches: [],
      })
    ).toBe("main");
  });

  it("savesForBranch scopes saves by branch and withBranchHref updates query cleanly", () => {
    const mainSave = save("m1", 0, "120", { branchId: 1, branch: "main" });
    const altSave = save("a1", 5, "124", { branchId: 2, branch: "alt" });
    const legacySave = save("l1", 1, "118", { branchId: null, branch: null });

    expect(
      savesForBranch([altSave, legacySave, mainSave], {
        id: 2,
        name: "alt",
        isCurrent: false,
      }).map((s) => s.id)
    ).toEqual([altSave.id]);
    expect(
      savesForBranch([altSave, legacySave, mainSave], {
        id: 1,
        name: "main",
        isCurrent: true,
      }).map((s) => s.id)
    ).toEqual([legacySave.id, mainSave.id]);

    expect(withBranchHref("/project/1/session/9", "alt mix")).toBe(
      "/project/1/session/9?branch=alt+mix"
    );
    expect(
      withBranchHref("/project/1/session/9?standalone=1&branch=main", "alt")
    ).toBe("/project/1/session/9?standalone=1&branch=alt");
    expect(
      withBranchHref("/project/1/session/9?standalone=1&branch=main", null)
    ).toBe("/project/1/session/9?standalone=1");
  });

  it("consumes server-precomputed chips and baselines when save meta is omitted", () => {
    const s1 = save("slim-1", 0, "120", {
      meta: undefined,
      hasMeta: true,
      dawVersion: "Live 12.1",
      previousId: null,
      chips: [{ label: "First save seen", kind: "first" }],
    });
    const s2 = save("slim-2", 5, "124", {
      meta: undefined,
      hasMeta: true,
      dawVersion: "Live 12.1",
      previousId: s1.id,
      chips: [{ label: "tempo 120 → 124", kind: "tempo" }],
    });
    const s3 = save("slim-3", 10, "128", {
      meta: undefined,
      hasMeta: true,
      dawVersion: "Live 12.1",
      previousId: s2.id,
      chips: [{ label: "tempo 124 → 128", kind: "tempo" }],
    });
    const c1 = commit("initial", [s1], null, {
      baselineSaveId: null,
      chipsKnown: true,
      chips: [{ label: "First save seen", kind: "first" }],
    });
    const c2 = commit("faster", [s2], c1, {
      baselineSaveId: s1.id,
      chipsKnown: true,
      chips: [{ label: "tempo 120 → 124", kind: "tempo" }],
    });

    const built = buildCommits({ commits: [c2, c1], saves: [s3, s2, s1] });
    expect(built[0]).toMatchObject({
      id: c2.id,
      saveId: s2.id,
      baselineSaveId: s1.id,
      chipsKnown: true,
      chips: [{ label: "tempo 120 → 124", kind: "tempo" }],
    });
    expect(built[0]!.saves[0]).toMatchObject({
      id: s2.id,
      previousId: s1.id,
      chips: [{ label: "tempo 120 → 124", kind: "tempo" }],
    });
    expect(built[1]).toMatchObject({
      id: c1.id,
      saveId: s1.id,
      baselineSaveId: null,
      chipsKnown: true,
      chips: [{ label: "First save seen", kind: "first" }],
    });

    const pending = uncommittedSaves({
      commits: [c2, c1],
      saves: [s3, s2, s1],
    });
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({
      id: s3.id,
      previousId: s2.id,
      chips: [{ label: "tempo 124 → 128", kind: "tempo" }],
    });
  });

  it("commitLabelsBySaveId maps each commit save id to its message and branch", () => {
    const { commits, s } = history();
    const labels = commitLabelsBySaveId(commits);

    expect(labels.get(s.s1.id)).toEqual({ message: "first", branch: "main" });
    expect(labels.get(s.s4.id)).toEqual({ message: "cp2", branch: "main" });
    expect(labels.get(s.s5.id)).toEqual({ message: "second", branch: "main" });
    expect(labels.get(s.s3.id)).toBeUndefined();
  });

  it("links predecessors accurately across a 1,500-save history", () => {
    const total = 1500;
    const allSaves: SessionSave[] = [];
    for (let i = 0; i < total; i++) {
      allSaves.push(save(`bulk-${i}`, i, String(100 + (i % 40))));
    }
    const allCommits: SessionCommit[] = [];
    let parent: SessionCommit | null = null;
    for (let i = 0; i < 500; i++) {
      const covered = allSaves.slice(i * 3, i * 3 + 3);
      const next = commit(`c-${i}`, covered, parent);
      allCommits.push(next);
      parent = next;
    }
    allCommits.reverse();

    const built = buildCommits({
      commits: allCommits,
      saves: [...allSaves].reverse(),
    });
    expect(built).toHaveLength(500);
    expect(built[0]!.baselineSaveId).toBe(allSaves[total - 4]!.id);
    expect(built[0]!.saves.map((entry) => entry.previousId)).toEqual([
      allSaves[total - 2]!.id,
      allSaves[total - 3]!.id,
      allSaves[total - 4]!.id,
    ]);
    expect(built.at(-1)!.baselineSaveId).toBeNull();
    expect(built.at(-1)!.saves.at(-1)!.previousId).toBeNull();
  });
});
