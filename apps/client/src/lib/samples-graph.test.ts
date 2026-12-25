import { describe, expect, it } from "bun:test";
import { DEFAULT_SHELL } from "@/lib/policies/shell";
import type { SampleUsage, SessionSummary } from "@workspace/api/api";
import {
  type SamplesDefaults,
  samplesGraph,
  samplesPageHref,
} from "./samples-graph";

const DEFAULTS = DEFAULT_SHELL.inventoryDefaults.samples;

const session = (
  id: number,
  name: string,
  trackId: number | null
): SessionSummary => ({
  id,
  name,
  daw: "ableton",
  dawName: null,
  trackId,
  trackTitle: null,
  main: false,
  updatedAt: "2026-09-01T00:00:00.000Z",
  archived: false,
});

const usage = (
  path: string,
  sessionIds: number[],
  extra: Partial<SampleUsage> = {}
): SampleUsage => ({
  path,
  kind: "project",
  sessions: sessionIds.length,
  sessionIds,
  missing: false,
  ...extra,
});

const SESSIONS = [
  session(1, "Invented Set A", 10),
  session(2, "Invented Set B", null),
  session(3, "Invented Set C", 11),
];

const USAGE = [
  usage("/Users/demo/Samples/Shared Kick.wav", [1, 2]),
  usage("/Users/demo/Samples/Lost Hat.wav", [2, 3], { missing: true }),
  usage("Samples/Imported/Own Pad.wav", [1]),
  usage("/Library/Core/Drums/Core Clap.wav", [1, 3], { kind: "library" }),
];

describe("samplesGraph", () => {
  it("hides library samples unless toggled on and filters missing tab without changing totals", () => {
    const off = samplesGraph(USAGE, SESSIONS, {
      projectId: 7,
      show: "missing",
      library: false,
      defaults: DEFAULTS,
    });
    expect(off.samples.map((s) => s.path)).toEqual([
      "/Users/demo/Samples/Lost Hat.wav",
    ]);
    expect(off.left.map((n) => n.id)).toEqual(["2", "3"]);
    expect(off.counts).toEqual({
      samples: 3,
      sets: 3,
      shared: 2,
      missing: 1,
      hidden: 1,
    });

    const on = samplesGraph(USAGE, SESSIONS, {
      projectId: 7,
      show: "all",
      library: true,
      defaults: DEFAULTS,
    });
    expect(on.samples).toHaveLength(4);
    expect(on.counts).toMatchObject({ shared: 3, hidden: 0 });
  });

  it("drops unknown session ids from cables and counts", () => {
    const graph = samplesGraph(
      [usage("/Users/demo/Samples/Shared Kick.wav", [1, 99])],
      SESSIONS,
      { projectId: 7, show: "all", library: false, defaults: DEFAULTS }
    );
    expect(graph.left.map((n) => n.id)).toEqual(["1"]);
    expect(graph.counts).toEqual({
      samples: 1,
      sets: 1,
      shared: 0,
      missing: 0,
      hidden: 0,
    });
  });
});

describe("samplesPageHref", () => {
  it("omits params matching viewer defaults, spells out departures including off flags, and encodes paths with &", () => {
    const own: SamplesDefaults = {
      show: "missing",
      library: true,
      stock: true,
    };
    expect(
      samplesPageHref(7, { show: "missing", library: true, stock: true }, own)
    ).toBe("/project/7/samples");

    const href = samplesPageHref(
      7,
      {
        show: "all",
        library: false,
        stock: false,
        sample: "/Users/demo/Drums & Perc/Hat.wav",
      },
      own
    );
    const params = new URL(href, "http://x").searchParams;
    expect(params.get("show")).toBe("all");
    expect(params.get("library")).toBe("0");
    expect(params.get("stock")).toBe("0");
    expect(params.get("sample")).toBe("/Users/demo/Drums & Perc/Hat.wav");
  });
});
