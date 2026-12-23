import type { SessionCommit, SessionSave } from "@workspace/api/api";
import { describe, expect, it } from "bun:test";
import {
  buildCommits,
  clearCompareHref,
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

  it("resolves baselines per branch without cross-branch leaks, including branchless saves", () => {
    const m1 = save("mb-m1", 0, "120", { branchId: 1 });
    const a1 = save("mb-a1", 5, "130", { branchId: 2 });
    const m2 = save("mb-m2", 10, "122", { branchId: 1 });
    const a2 = save("mb-a2", 15, "132", { branchId: 2 });
    const b1 = save("mb-b1", 2, "100", {
      branchId: null as unknown as number,
    });
    const b2 = save("mb-b2", 12, "105", {
      branchId: null as unknown as number,
    });

    const cM1 = commit("m1", [m1], null, { branch: "main" });
    const cM2 = commit("m2", [m2], cM1, { branch: "main" });
    const cA1 = commit("a1", [a1], null, { branch: "alt" });
    const cA2 = commit("a2", [a2], cA1, { branch: "alt" });

    const built = buildCommits({
      commits: [cA2, cM2, cA1, cM1],
      saves: [m1, a1, m2, a2, b1, b2],
    });

    const byMsg = (msg: string) => built.find((c) => c.message === msg)!;
    expect(byMsg("m1").baselineSaveId).toBeNull();
    expect(byMsg("a1").baselineSaveId).toBeNull();
    expect(byMsg("m2").baselineSaveId).toBe(m1.id);
    expect(byMsg("m2").chips.map((c) => c.label)).toEqual(["tempo 120 → 122"]);
    expect(byMsg("a2").baselineSaveId).toBe(a1.id);
    expect(byMsg("a2").chips.map((c) => c.label)).toEqual(["tempo 130 → 132"]);

    // Branchless saves form their own sequence under key 0 without linking to branch 1 or 2.
    const branchlessRows = uncommittedSaves({
      commits: [],
      saves: [b1, m1, b2, a1],
    });
    const rowB1 = branchlessRows.find((r) => r.id === b1.id)!;
    const rowB2 = branchlessRows.find((r) => r.id === b2.id)!;
    expect(rowB1.previousId).toBeNull();
    expect(rowB2.previousId).toBe(b1.id);
    expect(rowB2.chips.map((c) => c.label)).toEqual(["tempo 100 → 105"]);
  });

  it("breaks equal-ms ties by ISO string then numeric id, and treats invalid ISO dates as epoch 0", () => {
    // Same epoch ms (2026-06-01T10:00:00Z), different ISO strings: "+00:00" < "Z" lexicographically.
    const isoOffset = save("tie-offset", 0, "120", {
      id: 500,
      fileUpdatedAt: "2026-06-01T10:00:00+00:00",
    });
    const isoZuluLowId = save("tie-z-low", 0, "121", {
      id: 501,
      fileUpdatedAt: "2026-06-01T10:00:00Z",
    });
    const isoZuluHighId = save("tie-z-high", 0, "122", {
      id: 502,
      fileUpdatedAt: "2026-06-01T10:00:00Z",
    });

    // Invalid ISO dates fall back to 0 ms, tying with 1970-01-01T00:00:00.000Z by ISO string then id.
    const epochZero = save("epoch-zero", 0, "110", {
      id: 499,
      fileUpdatedAt: "1970-01-01T00:00:00.000Z",
    });
    const invalidA = save("invalid-a", 0, "111", {
      id: 498,
      fileUpdatedAt: "invalid-a",
    });
    const invalidB = save("invalid-b", 0, "112", {
      id: 497,
      fileUpdatedAt: "invalid-b",
    });

    const orderedDesc = knownSaves(
      [isoZuluLowId, invalidB, isoOffset, epochZero, isoZuluHighId, invalidA],
      []
    );
    // Ascending order: epochZero ("1970...") < invalidA ("invalid-a") < invalidB ("invalid-b")
    // < isoOffset ("...+00:00") < isoZuluLowId ("...Z", 501) < isoZuluHighId ("...Z", 502).
    expect(orderedDesc.map((s) => s.id)).toEqual([
      isoZuluHighId.id,
      isoZuluLowId.id,
      isoOffset.id,
      invalidB.id,
      invalidA.id,
      epochZero.id,
    ]);

    const rows = uncommittedSaves({
      commits: [],
      saves: [
        isoZuluHighId,
        invalidA,
        isoOffset,
        invalidB,
        epochZero,
        isoZuluLowId,
      ],
    });
    expect(rows.map((r) => [r.id, r.previousId])).toEqual([
      [isoZuluHighId.id, isoZuluLowId.id],
      [isoZuluLowId.id, isoOffset.id],
      [isoOffset.id, invalidB.id],
      [invalidB.id, invalidA.id],
      [invalidA.id, epochZero.id],
      [epochZero.id, null],
    ]);
  });
});
