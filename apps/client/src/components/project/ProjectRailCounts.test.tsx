import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "bun:test";
import type { CollectionSummary, ProjectCounts } from "@workspace/api/api";
import { ProjectRailCounts } from "./ProjectRailCounts";

describe("ProjectRailCounts", () => {
  it("counts distinct project tracks from countsPromise rather than summing collections", async () => {
    const collections = [
      { id: 1, title: "EP", trackCount: 4 },
      { id: 2, title: "Live", trackCount: 4 },
    ] as CollectionSummary[];
    const counts: ProjectCounts = {
      activeTracks: 5,
      archivedTracks: 0,
      archivedCollections: 0,
      activeSessions: 0,
      unassignedSets: 0,
      missingSamples: 0,
      hasSets: false,
    };

    const element = await ProjectRailCounts({
      name: "Album",
      collectionsPromise: Promise.resolve(collections),
      countsPromise: Promise.resolve(counts),
    });

    const html = renderToStaticMarkup(element);
    expect(html).toContain("2 collections · 5 tracks");
    expect(html).not.toContain("8 tracks");
  });

  it("links collections and tracks counts when projectId is supplied", async () => {
    const element = await ProjectRailCounts({
      projectId: 7,
      name: "Album",
      collectionsPromise: Promise.resolve([
        { id: 1, title: "EP", trackCount: 4 },
      ] as CollectionSummary[]),
      countsPromise: Promise.resolve({
        activeTracks: 5,
        archivedTracks: 0,
        archivedCollections: 0,
        activeSessions: 0,
        unassignedSets: 0,
        missingSamples: 0,
        hasSets: false,
      }),
    });

    const html = renderToStaticMarkup(element);
    expect(html).toContain('href="/project/7/collection/all"');
    expect(html).toContain('href="/project/7/track/all"');
  });
});
