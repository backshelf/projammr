import { describe, expect, it } from "bun:test";
import type { DemoSet } from "./demo-set";
import type { DemoSession } from "./model";
import { buildHistory } from "./session-history";

describe("buildHistory guards", () => {
  it("terminates on cyclic groupId links without hanging", () => {
    const set: DemoSet = {
      tempo: 120,
      tracksCount: 2,
      structure: {
        tracks: [
          {
            id: 1,
            groupId: 2,
            kind: "group",
            name: "Group A",
            devices: [],
          },
          {
            id: 2,
            groupId: 1,
            kind: "group",
            name: "Group B",
            devices: [],
          },
          {
            id: 3,
            kind: "audio",
            name: "Kick",
            devices: [],
          },
        ],
        clips: { audio: 4, midi: 2 },
      },
    };
    const session: DemoSession = {
      key: "cycle-session",
      track: "t1",
      main: true,
      home: "/Users/demo",
      machine: "studio",
      localPath: "/Users/demo/Cycle.als",
      savedAt: "2026-06-10T18:00:00Z",
      savedMessage: "Final",
      history: [
        {
          at: "2026-06-01T18:00:00Z",
          tempo: 120,
          topLevel: ["Kick"],
          returns: false,
          saves: 0,
          message: "Initial",
        },
      ],
    };

    const saves = buildHistory(set, session);
    expect(saves).toHaveLength(1);
    expect(saves[0]?.kind).toBe("milestone");
  });

  it("avoids NaN when a set has zero non-return tracks", () => {
    const set: DemoSet = {
      tempo: 120,
      tracksCount: 0,
      structure: {
        tracks: [
          {
            id: 1,
            kind: "return",
            name: "A Reverb",
            devices: [],
          },
        ],
        clips: { audio: 4, midi: 2 },
      },
    };
    const session: DemoSession = {
      key: "returns-only",
      track: "t1",
      main: true,
      home: "/Users/demo",
      machine: "studio",
      localPath: "/Users/demo/Returns.als",
      savedAt: "2026-06-10T18:00:00Z",
      savedMessage: "Final",
      history: [
        {
          at: "2026-06-01T18:00:00Z",
          tempo: 120,
          topLevel: [],
          returns: true,
          saves: 1,
          message: "Empty start",
        },
      ],
    };

    const saves = buildHistory(set, session);
    expect(saves.length).toBeGreaterThanOrEqual(1);
    for (const save of saves) {
      expect(Number.isNaN(save.meta.tracksCount ?? 0)).toBe(false);
      expect(Number.isNaN(save.meta.structure?.clips?.audio ?? 0)).toBe(false);
      expect(Number.isNaN(save.meta.structure?.clips?.midi ?? 0)).toBe(false);
    }
  });
});
