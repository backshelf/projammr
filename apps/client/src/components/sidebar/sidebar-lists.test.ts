import { describe, expect, it } from "bun:test";
import { DEFAULT_SHELL } from "@/lib/policies/shell";
import {
  orderCollections,
  recentNotes,
  recentSessions,
  recentTracks,
} from "./sidebar-lists";

const track = (id: number, archived = false) => ({
  id,
  archivedAt: archived ? "2026-09-01T00:00:00.000Z" : null,
});

const tracks = [
  track(1),
  track(2, true),
  track(3),
  track(4),
  track(5),
  track(6),
  track(7),
];

describe("sidebar-lists", () => {
  it("slices recent tracks respecting recentsSkipArchived and recentItems", () => {
    expect(recentTracks(tracks, DEFAULT_SHELL).map((t) => t.id)).toEqual([
      1, 3, 4, 5, 6,
    ]);
    expect(
      recentTracks(tracks, {
        recentItems: 3,
        recentsSkipArchived: false,
      }).map((t) => t.id)
    ).toEqual([1, 2, 3]);
    expect(recentTracks(tracks, { ...DEFAULT_SHELL, recentItems: 0 })).toEqual(
      []
    );
  });

  it("slices recent sessions skipping archived tracks before counting when configured", () => {
    const sessions = [
      { id: 1, archived: true },
      { id: 2, archived: false },
      { id: 3, archived: false },
    ];
    expect(recentSessions(sessions, DEFAULT_SHELL).map((s) => s.id)).toEqual([
      2, 3,
    ]);
    expect(
      recentSessions(sessions, {
        recentItems: 2,
        recentsSkipArchived: false,
      }).map((s) => s.id)
    ).toEqual([1, 2]);
  });

  it("orders recent notes by updatedAt descending and caps to recentItems", () => {
    const notes = [
      { id: 1, updatedAt: "2026-09-01T00:00:00.000Z" },
      { id: 2, updatedAt: "2026-09-03T00:00:00.000Z" },
      { id: 3, updatedAt: "2026-09-02T00:00:00.000Z" },
    ];
    expect(
      recentNotes(notes, { ...DEFAULT_SHELL, recentItems: 2 }).map((n) => n.id)
    ).toEqual([2, 3]);
  });

  it("orders collections by release date, title, or edited date without mutating input", () => {
    const collections = [
      { title: "B", releaseDate: null, updatedAt: "2026-09-03T00:00:00.000Z" },
      {
        title: "C",
        releaseDate: "2026-01-01",
        updatedAt: "2026-09-01T00:00:00.000Z",
      },
      { title: "A", releaseDate: null, updatedAt: "2026-09-02T00:00:00.000Z" },
      {
        title: "D",
        releaseDate: "2026-06-01",
        updatedAt: "2026-08-01T00:00:00.000Z",
      },
    ];
    const given = [...collections];
    const titles = (order: Parameters<typeof orderCollections>[1]) =>
      orderCollections(given, order).map((c) => c.title);

    expect(titles(DEFAULT_SHELL.sidebarCollectionOrder)).toEqual([
      "D",
      "C",
      "A",
      "B",
    ]);
    expect(titles("title")).toEqual(["A", "B", "C", "D"]);
    expect(titles("edited")).toEqual(["B", "A", "C", "D"]);
    expect(given).toEqual(collections);
  });
});
