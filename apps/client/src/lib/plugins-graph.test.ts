import { describe, expect, it } from "bun:test";
import { DEFAULT_SHELL } from "@/lib/policies/shell";
import type { PluginUsage, SessionSummary } from "@workspace/api/api";
import {
  type PluginsDefaults,
  pluginsGraph,
  pluginsPageHref,
} from "./plugins-graph";

const DEFAULTS = DEFAULT_SHELL.inventoryDefaults.plugins;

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

const device = (
  name: string,
  sessionIds: number[],
  extra: Partial<PluginUsage> = {}
): PluginUsage => ({
  name,
  sessions: sessionIds.length,
  tracks: sessionIds.length,
  sessionIds,
  sessionTracks: sessionIds.map(() => 1),
  origin: "builtin",
  ...extra,
});

const SESSIONS = [
  session(1, "Invented Set A", 10),
  session(2, "Invented Set B", null),
  session(3, "Invented Set C", 11),
];

const USAGE = [
  device("Wobbleforge", [1, 2, 3], {
    origin: "plugin",
    host: "vst3",
    manufacturer: "Nimbus Audio",
  }),
  device("Compressor", [1, 3]),
];

describe("pluginsGraph", () => {
  it("filters rows, nodes, and sets by origin while keeping project totals unchanged", () => {
    const graph = pluginsGraph(USAGE, SESSIONS, {
      projectId: 7,
      origin: "builtin",
      defaults: DEFAULTS,
    });
    expect(graph.plugins.map((p) => p.name)).toEqual(["Compressor"]);
    expect(graph.left.map((n) => n.id)).toEqual(["1", "3"]);
    expect(graph.counts).toEqual({ devices: 2, sets: 3, thirdParty: 1 });
  });

  it("drops unknown session ids and preserves track-scoped session links and per-set track counts", () => {
    const graph = pluginsGraph(
      [device("Compressor", [1, 99], { sessionTracks: [4, 1] })],
      SESSIONS,
      {
        projectId: 7,
        trackTitles: new Map([[10, "Invented Track"]]),
        defaults: DEFAULTS,
      }
    );
    expect(graph.left).toEqual([
      {
        id: "1",
        label: "Invented Set A",
        meta: "Invented Track",
        href: "/project/7/track/10/session/1",
      },
    ]);
    expect(graph.cables).toEqual([{ left: "1", right: "Compressor", uses: 4 }]);
  });
});

describe("pluginsPageHref", () => {
  it("omits params matching viewer defaults, spells out departures, and encodes device names with &", () => {
    const own: PluginsDefaults = { origin: "builtin", stock: true };
    expect(pluginsPageHref(7, { origin: "builtin", stock: true }, own)).toBe(
      "/project/7/plugins"
    );

    const href = pluginsPageHref(
      7,
      { origin: "all", stock: false, device: "Drums & Perc 2" },
      own
    );
    const params = new URL(href, "http://x").searchParams;
    expect(params.get("origin")).toBe("all");
    expect(params.get("stock")).toBe("0");
    expect(params.get("device")).toBe("Drums & Perc 2");

    // Without defaults, origin is always serialized explicitly for cross-page deep links.
    const explicit = pluginsPageHref(7, {
      origin: "builtin",
      device: "EQ Eight",
    });
    const explicitParams = new URL(explicit, "http://x").searchParams;
    expect(explicitParams.get("origin")).toBe("builtin");
    expect(explicitParams.get("device")).toBe("EQ Eight");
  });
});
