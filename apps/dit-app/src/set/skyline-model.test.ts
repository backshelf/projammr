import { describe, expect, test } from "bun:test";
import type { StructureDiff } from "@workspace/session-diff";

import type { SetMeta, StructureTrack } from "../ipc";
import { base } from "../test-support";
import {
  describeRow,
  litRows,
  skylineStructure,
  summarize,
} from "./skyline-model";

const head = base.headMeta as SetMeta;
const latest = base.latestMeta as SetMeta;
const drums: StructureTrack = {
  kind: "audio",
  name: "Drums",
  devices: ["Drum Rack"],
  id: 1,
};
const bass: StructureTrack = {
  kind: "midi",
  name: "Bass",
  devices: ["Operator"],
  id: 2,
};
const bassWithEq: StructureTrack = {
  ...bass,
  devices: ["Operator", "EQ Eight"],
};
const statuses = (
  structure: StructureDiff | null
): [string, string][] | undefined =>
  structure?.rows.map((row) => [row.name, row.status]);

describe("skyline-model", () => {
  test("diffs head vs latest/changed tracks, marks all added without head, and returns null without tracks", () => {
    const diff = skylineStructure({
      head,
      latest,
      live: null,
      changed: ["Drums"],
    })!;
    expect(statuses(diff)).toEqual([
      ["Drums", "changed"],
      ["Bass", "changed"],
      ["Pad", "added"],
      ["Master", "same"],
    ]);
    expect(litRows(diff).map((r) => r.name)).toEqual(["Drums", "Bass", "Pad"]);

    expect(
      skylineStructure({
        head: null,
        latest,
        live: null,
        changed: [],
      })?.rows.every((r) => r.status === "added")
    ).toBe(true);
    expect(
      litRows(
        skylineStructure({ head, latest: head, live: null, changed: [] })!
      )
    ).toEqual([]);
    expect(
      skylineStructure({ head, latest: null, live: null, changed: [] })
    ).toBeNull();
    expect(
      skylineStructure({
        head,
        latest: { ...latest, structure: null },
        live: null,
        changed: [],
      })
    ).toBeNull();
  });

  test("pairs live script tracks (positional ids + master) against saved XML ids and shifted track numbers", () => {
    const savedHead: SetMeta = {
      ...head,
      structure: {
        tracks: [
          { kind: "audio", name: "1-Deleted", devices: [], id: 19 },
          { kind: "group", name: "2-Group", devices: [], id: 73 },
          {
            kind: "midi",
            name: "3-Serum 2",
            devices: ["Serum 2"],
            id: 74,
            groupId: 73,
          },
          { kind: "audio", name: "DRUMS", devices: [], id: 107 },
        ],
      },
    };
    const liveFromScript: StructureTrack[] = [
      { kind: "group", name: "1-Group", devices: [], id: 0 },
      {
        kind: "midi",
        name: "2-Serum 2",
        devices: ["Serum 2"],
        id: 1,
        groupId: 0,
      },
      { kind: "audio", name: "DRUMS", devices: [], id: 2 },
      { kind: "master", name: "Master", devices: [], id: 3 },
    ];
    const structure = skylineStructure({
      head: savedHead,
      latest: savedHead,
      live: liveFromScript,
      changed: [],
    })!;

    expect(statuses(structure)).toEqual([
      ["1-Deleted", "removed"],
      ["1-Group", "same"],
      ["2-Serum 2", "same"],
      ["DRUMS", "same"],
    ]);
    expect(summarize(structure, true)).toBe(
      "1 track changed since the last commit"
    );
  });

  test("describes row changes and summarizes committed, uncommitted, and unchanged sets", () => {
    const structure = skylineStructure({
      head,
      latest,
      live: null,
      changed: [],
    })!;
    const named = (name: string): string =>
      describeRow(structure.rows.find((row) => row.name === name)!);

    expect(named("Bass")).toBe("Bass \u00b7 +EQ Eight");
    expect(named("Pad")).toBe("Pad \u00b7 added");
    expect(named("Drums")).toBe("Drums \u00b7 1 device");
    expect(named("Master")).toBe("Master");

    expect(
      describeRow(
        skylineStructure({ head, latest, live: null, changed: ["Drums"] })!
          .rows[0]!
      )
    ).toBe("Drums \u00b7 edited");

    expect(
      describeRow(
        skylineStructure({
          head: { ...head, structure: { tracks: [bassWithEq] } },
          latest: { ...latest, structure: { tracks: [bass] } },
          live: null,
          changed: [],
        })!.rows[0]!
      )
    ).toBe("Bass \u00b7 \u2212EQ Eight");

    expect(
      describeRow(
        skylineStructure({
          head: { ...head, structure: { tracks: [drums] } },
          latest: {
            ...latest,
            structure: { tracks: [{ ...drums, name: "Kit" }] },
          },
          live: null,
          changed: [],
        })!.rows[0]!
      )
    ).toBe("Kit \u00b7 was Drums");

    expect(summarize(structure, true)).toBe(
      "2 tracks changed since the last commit"
    );
    expect(summarize(structure, false)).toBe("4 tracks, none committed yet");
    expect(
      summarize(
        skylineStructure({ head, latest: head, live: null, changed: [] })!,
        true
      )
    ).toBe("No track has changed since the last commit");
  });
});
