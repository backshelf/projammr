import { describe, expect, it } from "bun:test";

import {
  type GroupSummary,
  type Section,
  sectionDrillIn,
  sectionize,
} from "./group-sections";

type Row = { id: number; labels: string[] };

const groups: GroupSummary[] = [
  { key: "a", label: "Alpha", count: 5 },
  { key: "b", label: "Beta", count: 3 },
  { key: "__none__", label: "No labels", count: 2 },
];

describe("sectionize", () => {
  it("places multi-key rows in every matching section and uses server counts", () => {
    const sections = sectionize<Row>(
      [
        { id: 1, labels: ["a", "b"] },
        { id: 2, labels: ["a"] },
      ],
      (r) => r.labels,
      groups
    );
    expect(sections.map((s) => s.key)).toEqual(["a", "b"]);
    expect(sections[0]!.rows.map((r) => r.id)).toEqual([1, 2]);
    expect(sections[0]!.count).toBe(5);
    expect(sections[1]!.rows.map((r) => r.id)).toEqual([1]);
  });

  it("buckets empty key lists under __none__", () => {
    const sections = sectionize<Row>(
      [{ id: 1, labels: [] }],
      (r) => r.labels,
      groups
    );
    expect(sections.map((s) => [s.key, s.label])).toEqual([
      ["__none__", "No labels"],
    ]);
  });
});

describe("sectionDrillIn", () => {
  const section = (over: Partial<Section<Row>> = {}): Section<Row> => ({
    key: "a",
    label: "Alpha",
    count: 5,
    rows: [{ id: 1, labels: ["a"] }],
    ...over,
  });

  it("drills into partial groups with a filterParam and withholds drill-in for full groups, missing params, or __none__", () => {
    expect(sectionDrillIn(section(), "status")).toEqual({
      param: "status",
      value: "a",
    });
    expect(sectionDrillIn(section({ count: 1 }), "status")).toBeNull();
    expect(sectionDrillIn(section(), undefined)).toBeNull();
    expect(sectionDrillIn(section({ key: "__none__" }), "status")).toBeNull();
  });
});
