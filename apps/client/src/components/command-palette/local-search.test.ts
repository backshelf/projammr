import {
  mergeProjectResults,
  scopeServerTypes,
  searchLocalIndex,
  type PaletteRecents,
} from "@/components/command-palette/local-search";
import type { SearchResult } from "@workspace/api/api";
import { describe, expect, it } from "bun:test";

const RECENTS: PaletteRecents = {
  projectId: 1,
  canEdit: true,
  collections: [
    {
      id: 1,
      title: "Low Tide EP",
      trackCount: 4,
      releaseDate: "2026-05-01",
      artwork: {
        assetPath: "images/ep.png",
        accentHue: 200,
        accentChroma: 0.1,
      },
    },
  ],
  tracks: [],
  indexTracks: [
    {
      id: 10,
      title: "Low Tide",
      artists: ["Klara Moon"],
      collectionTitle: "Low Tide EP",
      bpm: "124",
      musicalKey: "F# Minor",
      archived: false,
      artwork: null,
    },
    {
      id: 11,
      title: "Low Tide (Old Sketch)",
      artists: [],
      archived: true,
      artwork: null,
    },
  ],
  sessions: [],
  indexSessions: [
    {
      id: 20,
      name: "low_tide_v3",
      daw: "ableton",
      trackId: 10,
      trackTitle: "Low Tide",
      archived: false,
    },
  ],
  repos: [{ id: 30, name: "Low Tide Project" }],
  notes: [
    {
      id: 40,
      title: "Low Tide Chorus",
      preview: "water rises past the pier",
      pinned: true,
      track: { id: 10, title: "Low Tide", projectId: 1, projectName: "Album" },
    },
  ],
  projects: [
    { id: 1, name: "Current Low Tide", trackCount: 10 },
    { id: 2, name: "Low Tide B-Sides", trackCount: 3 },
  ],
};

describe("local-search", () => {
  it("resolves 0ms local matches across collections, tracks, sessions, repos, notes, and sibling projects (excluding active project)", () => {
    const hits = searchLocalIndex(RECENTS, 1, "low");

    expect(hits.projectResults.map((r) => `${r.type}:${r.id}`)).toEqual([
      "collection:1",
      "track:10",
      "track:11",
      "session:20",
      "repo:30",
    ]);
    expect(hits.notes.map((n) => n.item.id)).toEqual([40]);
    expect(hits.projects.map((p) => p.item.id)).toEqual([2]);
  });

  it("finds a track by the status, tempo and key its row prints", () => {
    const status = { name: "Mastering", colourHex: "#aabbcc", percentage: 80 };
    const index = {
      ...RECENTS,
      indexTracks: RECENTS.indexTracks?.map((track) =>
        track.id === 10 ? { ...track, status } : track
      ),
    };
    for (const query of ["mastering", "124 bpm", "f# minor"]) {
      expect(
        searchLocalIndex(index, 1, query).projectResults.map((r) => r.id)
      ).toEqual([10]);
    }
  });

  it("merges local and remote hits without duplicates, enriching snippets while preserving canonical group and live-first order", () => {
    const local = searchLocalIndex(RECENTS, 1, "low").projectResults;
    const remote: SearchResult[] = [
      {
        type: "track",
        id: 10,
        title: "Low Tide",
        subtitle: "Klara Moon · Low Tide EP · 124 BPM · F# Minor",
        projectId: 1,
        matchedField: "lyrics",
        snippet: "water rises past the pier",
        image: null,
        archived: false,
        score: 3.1,
      },
      {
        type: "commit",
        id: 99,
        title: "tightened low end on chorus",
        subtitle: "main · low_tide_v3",
        projectId: 1,
        matchedField: "message",
        parentType: "session",
        parentId: 20,
        image: null,
        archived: false,
        score: 2.2,
      },
    ];

    const merged = mergeProjectResults(local, remote);
    const track10s = merged.filter((r) => r.type === "track" && r.id === 10);
    expect(track10s).toHaveLength(1);
    expect(track10s[0]?.snippet).toBe("water rises past the pier");
    expect(merged.some((r) => r.type === "commit" && r.id === 99)).toBe(true);

    const firstArchived = merged.findIndex((r) => r.archived);
    expect(firstArchived).toBe(merged.length - 1);
    expect(merged[0]?.type).toBe("collection");
  });

  it("maps scope pills to server search types cleanly", () => {
    expect(scopeServerTypes("all")).toBeUndefined();
    expect(scopeServerTypes("collections")).toEqual(["collection"]);
    expect(scopeServerTypes("tracks")).toEqual(["track"]);
    expect(scopeServerTypes("studio")).toEqual([
      "session",
      "repo",
      "commit",
      "plugin",
      "sample",
    ]);
    expect(scopeServerTypes("notes")).toEqual(["comment"]);
    expect(scopeServerTypes("files")).toEqual(["asset"]);
    expect(scopeServerTypes("commands")).toEqual([]);
  });
});
