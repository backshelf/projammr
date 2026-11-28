import { describe, expect, it } from "bun:test";
import {
  editCollectionSchema,
  newCollectionSchema,
} from "./schema/collections.js";
import * as enums from "./schema/enums.js";
import { editProjectSchema, newProjectSchema } from "./schema/projects.js";
import {
  dawCapabilitiesSchema,
  editSessionSchema,
  newSessionSchema,
  normaliseRootNote,
  normaliseScale,
  sessionStructureSchema,
} from "./schema/sessions.js";
import { editStatusSchema, newStatusSchema } from "./schema/statuses.js";
import { editTrackSchema, newTrackSchema } from "./schema/tracks.js";

describe("write-schema security boundaries", () => {
  it("strips client-supplied id, timestamps, and archivedAt on create and edit", () => {
    const parsedTrack = newTrackSchema.parse({
      id: 5,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      archivedAt: "2026-01-01T00:00:00.000Z",
      title: "Low Tide",
      artists: ["Nel"],
      projectId: 1,
    });
    expect(parsedTrack).toEqual({
      title: "Low Tide",
      artists: ["Nel"],
      projectId: 1,
    });
    expect(
      editTrackSchema.parse({ archivedAt: "2026-01-01T00:00:00.000Z" })
    ).toEqual({});
    expect(
      newCollectionSchema.parse({
        id: 5,
        createdAt: "2026-01-01T00:00:00.000Z",
        title: "Up All Night",
        projectId: 1,
      })
    ).toEqual({ title: "Up All Night", projectId: 1 });
  });

  // A create names the project; an edit cannot rename it. Moving a row would
  // carry it past a gate that only ever checked where it came from.
  it("requires projectId on create and strips it from edit schemas", () => {
    for (const schema of [
      newTrackSchema,
      newCollectionSchema,
      newSessionSchema,
      newStatusSchema,
    ]) {
      expect(schema.shape).toHaveProperty("projectId");
    }

    for (const schema of [
      editTrackSchema,
      editCollectionSchema,
      editSessionSchema,
      editStatusSchema,
    ]) {
      expect(schema.shape).not.toHaveProperty("projectId");
    }

    expect(
      newTrackSchema.safeParse({ title: "Homeless", artists: [] }).success
    ).toBe(false);
  });

  // Cover images are written only through `/images/parent/*` and MCP's cover
  // tools so every cover backs onto a stored `images` row with a palette.
  it("leaves image out of project, collection and track create and edit schemas", () => {
    const externalUrl = "https://example.com/cover.jpg";

    for (const schema of [
      newProjectSchema,
      editProjectSchema,
      newCollectionSchema,
      editCollectionSchema,
      newTrackSchema,
      editTrackSchema,
    ]) {
      expect(schema.shape).not.toHaveProperty("image");
    }

    expect(
      newProjectSchema.parse({ name: "Tidal", links: [], image: externalUrl })
    ).not.toHaveProperty("image");
    expect(editTrackSchema.parse({ image: externalUrl })).toEqual({});
  });

  it("trims names/titles, rejects blank ones, and validates real YYYY-MM-DD calendar dates", () => {
    expect(
      newTrackSchema.safeParse({ title: "   ", artists: [], projectId: 1 })
        .success
    ).toBe(false);
    expect(editProjectSchema.safeParse({ name: "   " }).success).toBe(false);
    expect(
      newTrackSchema.parse({
        title: "  Low Tide  ",
        artists: [],
        projectId: 1,
      }).title
    ).toBe("Low Tide");

    // Rejects non-dates and impossible calendar dates like Feb 30 / month 13.
    expect(
      newCollectionSchema.safeParse({
        title: "EP",
        projectId: 1,
        releaseDate: "2026-02-30",
      }).success
    ).toBe(false);
    expect(
      editCollectionSchema.safeParse({ releaseDate: "2026-13-01" }).success
    ).toBe(false);
    expect(
      newTrackSchema.safeParse({
        title: "Single",
        projectId: 1,
        releaseDate: "2026-02-30",
      }).success
    ).toBe(false);

    const parsed = newCollectionSchema.parse({
      title: "EP",
      projectId: 1,
      releaseDate: "2026-02-28",
    });
    expect(parsed.releaseDate).toBe("2026-02-28");
    expect(typeof parsed.releaseDate).toBe("string");
  });

  it("coerces local-file timestamps from epoch milliseconds to Date", () => {
    const at = Date.UTC(2026, 0, 1);
    const parsed = newSessionSchema.parse({
      name: "low-tide.als",
      daw: "ableton",
      projectId: 1,
      localFileCreatedAt: at,
    });
    expect(parsed.localFileCreatedAt).toEqual(new Date(at));
  });
});

describe("musical key normalisation", () => {
  it("normalises enharmonics, accidentals and scale casing, and rejects non-pitches", () => {
    expect(normaliseRootNote("a♯")).toBe("A#");
    expect(normaliseRootNote("Bb")).toBe("A#");
    expect(normaliseRootNote("Cb")).toBe("B");
    expect(normaliseRootNote("B#")).toBe("C");
    expect(normaliseRootNote("Fb")).toBe("E");
    expect(normaliseRootNote("E#")).toBe("F");
    expect(normaliseRootNote("H")).toBeNull();
    expect(normaliseRootNote("C minor")).toBeNull();

    expect(normaliseScale("major")).toBe("Major");
    expect(normaliseScale("MINOR")).toBe("Minor");
    expect(normaliseScale("Dorian")).toBe("Dorian");
    expect(normaliseScale("   ")).toBeNull();

    expect(
      newSessionSchema.parse({
        name: "low-tide.als",
        daw: "ableton",
        projectId: 1,
        rootNote: "a♯",
        scale: "major",
      })
    ).toMatchObject({ rootNote: "A#", scale: "Major" });
    expect(editSessionSchema.parse({ rootNote: "Bb", scale: "" })).toEqual({
      rootNote: "A#",
      scale: null,
    });
    expect(editSessionSchema.safeParse({ rootNote: "X" }).success).toBe(false);
    expect(editSessionSchema.safeParse({ rootNote: null }).success).toBe(true);
  });
});

describe("DAW forward compatibility", () => {
  it("rejects legacy mixed-case daw ids and drops unknown capabilities from newer scanners", () => {
    expect(
      newSessionSchema.safeParse({
        name: "low-tide.als",
        daw: "ableton",
        projectId: 1,
      }).success
    ).toBe(true);
    expect(
      newSessionSchema.safeParse({
        name: "low-tide.als",
        daw: "Ableton",
        projectId: 1,
      }).success
    ).toBe(false);
    expect(
      dawCapabilitiesSchema.parse(["tempo", "a-future-capability", "structure"])
    ).toEqual(["tempo", "structure"]);
  });

  it("coerces unknown track kinds to 'other', drops bad colours, and accepts any plugin host id", () => {
    const structure = sessionStructureSchema.parse({
      tracks: [
        { kind: "folder", name: "Verse", devices: [], color: "#ff3636" },
        { kind: "audio", name: "Snare", devices: [], color: "red" },
      ],
      plugins: {
        Surge: { host: "clap", manufacturer: "Surge Synth Team" },
        "Pro-Q 4": { host: "aax" },
      },
    });

    expect(structure.tracks[0]?.kind).toBe("other");
    expect(structure.tracks.map((track) => track.color)).toEqual([
      "#ff3636",
      undefined,
    ]);
    expect(structure.clips).toBeUndefined();
    expect(structure.plugins).toEqual({
      Surge: { host: "clap", manufacturer: "Surge Synth Team" },
      "Pro-Q 4": { host: "aax" },
    });
    expect(
      sessionStructureSchema.safeParse({
        tracks: [],
        plugins: { Surge: { host: "CLAP Plugin" } },
      }).success
    ).toBe(false);
  });
});

describe("the Postgres enums", () => {
  const isPgEnum = (v: unknown): v is { enumValues: readonly string[] } =>
    typeof v === "function" && "enumValues" in v;

  const rawValues = Object.values(enums)
    .filter(Array.isArray)
    .map((raw) => JSON.stringify(raw));

  // Postgres enum ordering is part of the type, so a raw array that has
  // drifted in order is as wrong as one that has drifted in membership.
  it("take their values, in order, from an exported raw array", () => {
    const pgEnums = Object.entries(enums).filter(([, v]) => isPgEnum(v));
    expect(pgEnums.length).toEqual(rawValues.length);

    const orphans = pgEnums
      .filter(
        ([, value]) =>
          !isPgEnum(value) ||
          !rawValues.includes(JSON.stringify(value.enumValues))
      )
      .map(([name]) => name);

    expect(orphans).toEqual([]);
  });
});
