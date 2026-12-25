import { describe, expect, it } from "bun:test";
import { isProjectEmpty, stepsToShow } from "./setup";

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
