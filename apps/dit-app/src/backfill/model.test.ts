import { describe, expect, test } from "bun:test";
import {
  formattersFor,
  DEFAULT_FORMAT_PREFS,
} from "@workspace/ui/lib/formatters";

import {
  announcement,
  folderFigures,
  folderFacts,
  progressPercent,
  readout,
  stateKinds,
  stateLine,
  storageLine,
  targetForSession,
  targetForTrack,
  tickedPaths,
  toggled,
} from "./model";
import { folder, inState, mother } from "./test-support";

const format = formattersFor(DEFAULT_FORMAT_PREFS, "UTC");
const host = { host: "projammr.example" };
const GB = 1024 ** 3;

describe("backfill model", () => {
  test("tickedPaths excludes already-in-dit and unticked folders; toggled does not mutate input", () => {
    const folders = [folder("a"), folder("b"), folder("c", { already: true })];
    expect(tickedPaths(folders, new Set())).toEqual([
      folders[0]!.path,
      folders[1]!.path,
    ]);
    expect(tickedPaths(folders, new Set([folders[0]!.path]))).toEqual([
      folders[1]!.path,
    ]);

    const before = new Set(["a"]);
    expect([...toggled(before, "b")]).toEqual(["a", "b"]);
    expect([...toggled(before, "a")]).toEqual([]);
    expect([...before]).toEqual(["a"]);
  });

  test("formats folder facts, state lines, progress percentages, and figures", () => {
    expect(folderFacts(folder("a", { sets: 1, newest: null }), format)).toBe(
      "1 set · 2.3 GB"
    );
    expect(stateLine({ state: "idle" }, host, format)).toBeNull();
    expect(
      stateLine({ state: "committing", done: 12, of: 41 }, host, format)
    ).toBe("12 of 41 sets");
    expect(
      stateLine(
        { state: "uploading", sent: 3.1 * GB, of: 8.4 * GB },
        host,
        format
      )
    ).toBe("3.1 of 8.4 GB");
    expect(
      stateLine(
        { state: "uploading", sent: 850 * 1024 ** 2, of: 8.4 * GB },
        host,
        format
      )
    ).toBe("850 MB of 8.4 GB");
    expect(stateLine({ state: "waiting-for-hub" }, host, format)).toBe(
      "Waiting for projammr.example"
    );
    expect(
      stateLine({ state: "waiting-for-hub" }, { host: null }, format)
    ).toBe("Waiting for the hub");
    expect(
      stateLine({ state: "failed", reason: "It broke." }, host, format)
    ).toBe("It broke.");

    expect(progressPercent({ state: "committing", done: 1, of: 4 })).toBe(25);
    expect(progressPercent({ state: "uploading", sent: 0, of: 0 })).toBe(0);
    expect(progressPercent({ state: "done" })).toBe(100);
    expect(progressPercent({ state: "paused" })).toBeNull();

    expect(
      folderFigures(
        inState("a", { state: "committing", done: 2, of: 9 }),
        null,
        format
      )
    ).toEqual({ committed: "2 of 9", saves: "–", uploaded: "–" });
    expect(
      folderFigures(
        inState("b", { state: "done" }),
        { saves: 1200, sets: 9, bytes: 2.3 * GB },
        format
      )
    ).toEqual({ committed: "9", saves: "1,200", uploaded: "2.3 GB" });
  });

  test("formats storage quota lines and final history readout", () => {
    expect(storageLine({ bytes: 9 * GB, remaining: 9 * GB }, format)).toBe(
      "Needs 9 GB of your 9 GB left."
    );
    expect(storageLine({ bytes: 14.2 * GB, remaining: 9.8 * GB }, format)).toBe(
      "These folders need 14.2 GB and you have 9.8 GB left. Go back (⌘[) to untick folders until they fit."
    );
    expect(
      storageLine({ bytes: 14.2 * GB, remaining: 9.8 * GB }, format, "windows")
    ).toBe(
      "These folders need 14.2 GB and you have 9.8 GB left. Go back (Ctrl+[) to untick folders until they fit."
    );
    expect(
      storageLine({ bytes: 14.2 * GB, remaining: 9.8 * GB }, format, "linux")
    ).toBe(
      "These folders need 14.2 GB and you have 9.8 GB left. Go back (Ctrl+[) to untick folders until they fit."
    );
    expect(storageLine({ bytes: 14.2 * GB, remaining: null }, format)).toBe(
      "Needs 14.2 GB. No storage limit on this instance."
    );

    expect(
      readout(
        {
          firstSave: Date.UTC(2019, 2, 12, 12),
          saves: 3412,
          sets: 266,
          projects: 41,
        },
        format
      )
    ).toBe(
      "Your history goes back to March 2019: 3,412 saves across 266 sets in 41 projects."
    );
    expect(
      readout({ firstSave: null, saves: 2, sets: 1, projects: 1 }, format)
    ).toBe("2 saves across 1 set in 1 project.");
  });

  test("resolves track and session targets, keeping a matched session's track when choosing New session", () => {
    const choices = {
      tracks: mother.chosen!.tracks,
      sessions: mother.chosen!.sessions,
      newTrack: "science",
    };
    const [matched, , , fresh] = mother.chosen!.sets;

    expect(targetForTrack("12", choices)).toEqual({ kind: "track", id: 12 });
    expect(targetForTrack("new", choices)).toEqual({
      kind: "new-track",
      name: "science",
    });
    expect(targetForSession("813", fresh!, choices)).toEqual({
      kind: "session",
      id: 813,
    });
    expect(targetForSession("new", matched!, choices)).toEqual({
      kind: "track",
      id: 11,
    });
    expect(targetForSession("new", fresh!, choices)).toEqual({
      kind: "new-track",
      name: "science",
    });
  });

  test("live region announces only done/failed transitions and ignores counts, pauses, or newly mounted folders", () => {
    expect(
      announcement(new Map(), [inState("a", { state: "done" })])
    ).toBeNull();

    const before = stateKinds([
      inState("a", { state: "committing", done: 1, of: 3 }),
      inState("b", { state: "uploading", sent: 1, of: 2 }),
      inState("c", { state: "waiting" }),
    ]);
    expect(
      announcement(before, [
        inState("a", { state: "committing", done: 2, of: 3 }),
        inState("b", { state: "uploading", sent: 2, of: 2 }),
        inState("c", { state: "paused" }),
      ])
    ).toBeNull();
    expect(
      announcement(before, [
        inState("a", { state: "done" }),
        inState("b", { state: "uploading", sent: 1, of: 2 }),
        inState("c", { state: "waiting" }),
      ])
    ).toBe("a Project: done");
    expect(
      announcement(before, [
        inState("a", { state: "committing", done: 1, of: 3 }),
        inState("b", { state: "failed", reason: "Storage is full." }),
        inState("c", { state: "waiting" }),
      ])
    ).toBe("b Project: failed. Storage is full.");
  });
});
