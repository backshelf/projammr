import { describe, expect, it } from "bun:test";
import type { LogCommit } from "@workspace/ui/lib/commit-log";
import { defaultFormatters } from "@workspace/ui/lib/formatters";
import { timeRuler } from "@workspace/ui/lib/ruler-scale";
import {
  brushed,
  compareOf,
  compareOfBrush,
  lanesOf,
  navigable,
  placeOf,
  rulerSpan,
  rulerStates,
  step,
} from "./commit-ruler";

const T0 = Date.UTC(2026, 5, 1);
const HOUR = 3_600_000;
const iso = (hours: number) => new Date(T0 + hours * HOUR).toISOString();
const format = defaultFormatters("UTC");

const save = (
  id: number,
  hours: number,
  machineName: string | null = "studio"
) => ({
  id,
  fileUpdatedAt: iso(hours),
  machineName,
});

const commit = (
  id: number,
  hours: number,
  saveId: number,
  over: Partial<LogCommit> = {}
): LogCommit => ({
  id,
  hash: `${id}`.padEnd(64, "a"),
  shortId: `${id}`.padEnd(8, "a"),
  message: `commit ${id}`,
  kind: "user",
  branch: "main",
  committedAt: iso(hours),
  machineName: "studio",
  authorName: "Alex",
  saveId,
  baselineSaveId: null,
  chips: [],
  chipsKnown: true,
  saves: [],
  samplesReferenced: 0,
  samplesHeld: 0,
  timeInSet: null,
  ...over,
});

const describe_ = ({ kind, message }: { kind: string; message?: string }) =>
  message ?? kind;

const SAVES = [save(1, 0), save(2, 10), save(3, 20, "laptop"), save(4, 100)];
const COMMITS = [
  commit(12, 100, 4, { baselineSaveId: 3, kind: "checkpoint" }),
  commit(11, 20, 3, { baselineSaveId: 1, machineName: "laptop" }),
  commit(10, 0, 1),
];

const states = () =>
  rulerStates({ commits: COMMITS, saves: SAVES, describe: describe_ });

describe("commit-ruler", () => {
  it("computes spans, time-ruler stops, mark positions, and chronological save-before-commit order", () => {
    const all = states();
    expect(all.map((s) => s.key)).toEqual([
      "save:1",
      "commit:10",
      "save:2",
      "save:3",
      "commit:11",
      "save:4",
      "commit:12",
    ]);

    const [from, to] = rulerSpan(all, T0 + 200 * HOUR);
    expect([from, to]).toEqual([T0, T0 + 200 * HOUR]);
    expect(rulerSpan(all, T0 + HOUR)[1]).toBe(T0 + 100 * HOUR);
    expect(rulerSpan([], 5)).toEqual([5, 5]);

    const config = timeRuler(from, to, format);
    const at = (key: string) =>
      placeOf(
        all.find((s) => s.key === key)!,
        config
      );
    expect(at("save:1")).toBe(0);
    expect(at("save:2")).toBeCloseTo(5, 5);
    expect(at("commit:12")).toBeCloseTo(50, 5);

    expect(timeRuler(T0, T0, format).max - timeRuler(T0, T0, format).min).toBe(
      24 * HOUR
    );
    const week = timeRuler(T0, T0 + 7 * 24 * HOUR, format);
    expect(week.stops).toHaveLength(5);
    expect(week.format(T0)).toBe("1 Jun 2026");
    expect(timeRuler(T0, T0 + 12 * HOUR, format).format(T0)).toBe("00:00");
  });

  it("groups states into lanes by machine activity (unnamed last) and types commits/checkpoints/saves", () => {
    const withUnknown = rulerStates({
      commits: COMMITS,
      saves: [...SAVES, save(5, 5, null)],
      describe: describe_,
    });
    expect(lanesOf(withUnknown).map((lane) => lane.machine)).toEqual([
      "studio",
      "laptop",
      null,
    ]);
    expect(lanesOf(states())[1]!.states.map((s) => s.key)).toEqual([
      "save:3",
      "commit:11",
    ]);
    expect(
      Object.fromEntries(states().map((s) => [s.key, s.kind]))
    ).toMatchObject({
      "commit:10": "commit",
      "commit:12": "checkpoint",
      "save:1": "save",
    });
  });

  it("selects navigable marks and maps bidirectional drags with edge padding to compare ranges", () => {
    const config = timeRuler(T0, T0 + 200 * HOUR, format);
    expect(navigable(states()).map((s) => s.key)).toEqual([
      "commit:10",
      "commit:11",
      "commit:12",
    ]);
    expect(
      navigable(rulerStates({ commits: [], saves: SAVES, describe: describe_ }))
    ).toHaveLength(4);

    expect(brushed(states(), config, 5, 60).map((s) => s.key)).toEqual([
      "commit:11",
      "commit:12",
    ]);
    expect(brushed(states(), config, 60, 5)).toHaveLength(2);
    expect(brushed(states(), config, 11, 60)).toHaveLength(1);
    expect(brushed(states(), config, 11, 60, 2)).toHaveLength(2);

    expect(compareOfBrush(states(), config, 0, 60)).toEqual({
      fromId: 1,
      toId: 4,
    });
    expect(compareOfBrush(states(), config, 60, 0)).toEqual({
      fromId: 1,
      toId: 4,
    });
    expect(compareOfBrush(states(), config, 8, 12)).toEqual({
      fromId: 1,
      toId: 3,
    });
    expect(compareOfBrush(states(), config, 20, 40)).toBeNull();
  });

  it("orders click/shift-click pairs chronologically and handles lone saves with no baseline", () => {
    const all = states();
    const [first, , , second] = all;
    expect(compareOf(first!, second!)).toEqual({ fromId: 1, toId: 3 });
    expect(compareOf(second!, first!)).toEqual({ fromId: 1, toId: 3 });

    const lone = all.find((s) => s.key === "save:2")!;
    expect(compareOf(lone, lone)).toEqual({ fromId: null, toId: 2 });
  });

  it("steps keyboard navigation with boundary clamping and first/last/empty handling", () => {
    const marks = navigable(states());
    expect(step(marks, "commit:11", 1)!.key).toBe("commit:12");
    expect(step(marks, "commit:11", -1)!.key).toBe("commit:10");
    expect(step(marks, "commit:12", 1)!.key).toBe("commit:12");
    expect(step(marks, "commit:10", -1)!.key).toBe("commit:10");
    expect(step(marks, "commit:11", "first")!.key).toBe("commit:10");
    expect(step(marks, "commit:11", "last")!.key).toBe("commit:12");
    expect(step(marks, null, 1)!.key).toBe("commit:12");
    expect(step([], null, 1)).toBeNull();
  });
});
