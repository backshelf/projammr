import { describe, expect, it } from "bun:test";
import { CHAIN_CEILING, skylineOf } from "./skyline.js";
import type { DeviceRow, TrackRow } from "./structure.js";
import { lastIndexOf, rowTree, subtreeChanged, subtreeSize } from "./tree.js";

const chain = (
  length: number,
  status: DeviceRow["status"] = "same"
): DeviceRow[] =>
  Array.from({ length }, (_, i) => ({
    name: `Device ${i}`,
    status,
    origin: "builtin" as const,
  }));

const row = (name: string, over: Partial<TrackRow> = {}): TrackRow => ({
  key: name,
  kind: "audio",
  name,
  status: "same",
  devices: [],
  ...over,
});

const SET: TrackRow[] = [
  row("DRUMS", { kind: "group", id: 1, color: "#ff3636" }),
  row("Kick", { id: 2, groupId: 1 }),
  row("PERC", { kind: "group", id: 3, groupId: 1, color: "#5480e4" }),
  row("Shaker", { id: 4, groupId: 3, status: "added" }),
  row("Lead", { id: 5 }),
  row("A Reverb", { kind: "return", id: 6 }),
];

describe("rowTree", () => {
  it("nests groups, tracks subtree reach/changes, and promotes orphans with missing groups", () => {
    const [drums, lead, reverb] = rowTree(SET);

    expect(drums!.children.map((child) => child.row.name)).toEqual([
      "Kick",
      "PERC",
    ]);
    expect(drums!.children[1]!.children.map((c) => c.row.name)).toEqual([
      "Shaker",
    ]);
    expect([lead!.row.name, reverb!.row.name]).toEqual(["Lead", "A Reverb"]);
    expect(subtreeSize(drums!)).toBe(3);
    expect(lastIndexOf(drums!)).toBe(3);
    expect(subtreeChanged(drums!)).toBe(true);
    expect(subtreeChanged(lead!)).toBe(false);

    expect(
      rowTree([row("Kick", { id: 2, groupId: 99 })]).map((n) => n.row.name)
    ).toEqual(["Kick"]);
  });
});

describe("skylineOf", () => {
  it("scales bar levels relative to the heaviest track, capped at CHAIN_CEILING, using kept vs removed chains", () => {
    expect(
      skylineOf({
        rows: [
          row("Empty"),
          row("Half", { devices: chain(CHAIN_CEILING / 2) }),
          row("Heavy", { devices: chain(CHAIN_CEILING * 2) }),
        ],
        truncated: false,
      }).bars.map((b) => b.level)
    ).toEqual([0, 0.5, 1]);

    expect(
      skylineOf({
        rows: [
          row("Kick", { devices: chain(1) }),
          row("Bass", { devices: chain(3) }),
          row("Pad", { devices: chain(2) }),
        ],
        truncated: false,
      }).bars.map((b) => b.level)
    ).toEqual([1 / 3, 1, 2 / 3]);

    expect(
      skylineOf({
        rows: [
          row("Lead", {
            status: "changed",
            devices: [...chain(2), ...chain(2, "removed")],
          }),
          row("Riser", { status: "removed", devices: chain(4, "removed") }),
        ],
        truncated: false,
      }).bars.map((b) => b.level)
    ).toEqual([0.5, 1]);
  });

  it("marks track change statuses, return bus boundaries, and nested group spans", () => {
    const statusSkyline = skylineOf({
      rows: [
        row("Kept"),
        row("New", { status: "added" }),
        row("Gone", { status: "removed" }),
        row("Moved", { status: "renamed" }),
        row("Tweaked", { status: "changed" }),
      ],
      truncated: false,
    });
    expect(statusSkyline.bars.map((b) => b.mark)).toEqual([
      null,
      "added",
      "removed",
      "changed",
      "changed",
    ]);

    const setSkyline = skylineOf({ rows: SET, truncated: false });
    expect(setSkyline.bars.map((b) => b.busStart)).toEqual([
      false,
      false,
      false,
      false,
      false,
      true,
    ]);
    expect(setSkyline.spans).toEqual([
      { from: 0, to: 3, depth: 0, name: "DRUMS", color: "#ff3636" },
      { from: 2, to: 3, depth: 1, name: "PERC", color: "#5480e4" },
    ]);
  });

  it("includes child rows that precede their parent group in the group's span", () => {
    const childFirst: TrackRow[] = [
      row("Kick", { id: 2, groupId: 1 }),
      row("Snare", { id: 3, groupId: 1 }),
      row("DRUMS", { kind: "group", id: 1, color: "#ff3636" }),
      row("Lead", { id: 4 }),
    ];
    expect(skylineOf({ rows: childFirst, truncated: false }).spans).toEqual([
      { from: 0, to: 2, depth: 0, name: "DRUMS", color: "#ff3636" },
    ]);
  });
});
