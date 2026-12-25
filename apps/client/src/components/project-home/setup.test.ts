import { describe, expect, it } from "bun:test";
import type { ProjectToday } from "@workspace/api/api";
import {
  isProjectEmpty,
  splitAfterNews,
  stepsLead,
  stepsToShow,
} from "./setup";

describe("stepsToShow", () => {
  const nothing = { hasAudio: false, hasSaves: false, hasCompany: false };
  const all = { hasAudio: true, hasSaves: true, hasCompany: true };
  const viewer = {
    empty: false,
    canEdit: true,
    canInvite: true,
    wanted: true,
  };

  it("keeps the steps past the first track, until each is done", () => {
    const some = { ...nothing, hasAudio: true };
    expect(stepsToShow({ ...viewer, setup: some })).toEqual(some);
    expect(stepsToShow({ ...viewer, setup: all })).toBeNull();
  });

  it("does not wait on an invite the viewer may not send", () => {
    const alone = { ...all, hasCompany: false };
    expect(stepsToShow({ ...viewer, setup: alone })).toEqual(alone);
    expect(
      stepsToShow({ ...viewer, canInvite: false, setup: alone })
    ).toBeNull();
  });

  it("shows nothing on a project with work in it to a viewer, once hidden, or on a failed read", () => {
    expect(
      stepsToShow({ ...viewer, canEdit: false, setup: nothing })
    ).toBeNull();
    expect(
      stepsToShow({ ...viewer, wanted: false, setup: nothing })
    ).toBeNull();
    expect(stepsToShow({ ...viewer, setup: { error: "down" } })).toBeNull();
  });

  it("always has something for an empty project", () => {
    const empty = { ...viewer, empty: true, wanted: false };
    expect(stepsToShow({ ...empty, setup: all })).toEqual(all);
    expect(stepsToShow({ ...empty, setup: { error: "down" } })).toEqual(
      nothing
    );
  });
});

describe("stepsLead", () => {
  const worked = (count: number) => ({
    recentWork: Array.from(
      { length: count },
      () => ({}) as ProjectToday["recentWork"][number]
    ),
  });

  it("puts the steps first until the project is under way", () => {
    expect(stepsLead({ empty: true, today: worked(0) })).toBe(true);
    expect(stepsLead({ empty: false, today: worked(2) })).toBe(true);
    expect(stepsLead({ empty: false, today: worked(3) })).toBe(false);
    expect(stepsLead({ empty: false, today: { error: "down" } })).toBe(true);
  });
});

describe("splitAfterNews", () => {
  const list = (...ids: string[]) => ids.map((id) => ({ id, shown: true }));
  const ids = (order: ReturnType<typeof list>) =>
    splitAfterNews(order).map((part) => part.map(({ id }) => id));

  it("cuts after what is new, wherever the viewer keeps it", () => {
    expect(ids(list("new", "continue", "activity", "quiet"))).toEqual([
      ["new", "continue", "activity"],
      ["quiet"],
    ]);
    expect(ids(list("overview", "new", "quiet", "activity"))).toEqual([
      ["overview", "new"],
      ["quiet", "activity"],
    ]);
    expect(ids(list("quiet", "new"))).toEqual([["quiet", "new"], []]);
  });

  it("looks past hidden sections, and puts nothing first without any news", () => {
    expect(
      ids([
        { id: "new", shown: true },
        { id: "quiet", shown: false },
        { id: "activity", shown: true },
        { id: "tracks", shown: true },
      ])
    ).toEqual([["new", "activity"], ["tracks"]]);
    expect(ids(list("overview", "tracks"))).toEqual([
      [],
      ["overview", "tracks"],
    ]);
  });
});

describe("isProjectEmpty", () => {
  const emptyCounts = {
    collections: [],
    counts: {
      activeTracks: 0,
      archivedTracks: 0,
      archivedCollections: 0,
      activeSessions: 0,
      unassignedSets: 0,
      missingSamples: 0,
      hasSets: false,
    },
  };

  it("returns true when collections, live tracks, archived tracks, and sessions are all zero", () => {
    expect(isProjectEmpty(emptyCounts)).toBe(true);
  });

  it("returns false as soon as a collection, track, archived track, or session exists", () => {
    expect(isProjectEmpty({ ...emptyCounts, collections: [{ id: 1 }] })).toBe(
      false
    );
    expect(
      isProjectEmpty({
        ...emptyCounts,
        counts: { ...emptyCounts.counts, activeTracks: 1 },
      })
    ).toBe(false);
    expect(
      isProjectEmpty({
        ...emptyCounts,
        counts: { ...emptyCounts.counts, archivedTracks: 1 },
      })
    ).toBe(false);
    expect(
      isProjectEmpty({
        ...emptyCounts,
        counts: { ...emptyCounts.counts, activeSessions: 1 },
      })
    ).toBe(false);
  });

  it("returns false when any count query returns an ActionError", () => {
    const err = { error: "Failed to fetch" };
    expect(isProjectEmpty({ ...emptyCounts, collections: err })).toBe(false);
    expect(isProjectEmpty({ ...emptyCounts, counts: err })).toBe(false);
  });
});
