import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { getTableName, isTable } from "drizzle-orm";
import { describe, expect, it } from "bun:test";
import {
  collectionAttachments,
  projectAttachments,
  sessionAttachments,
  trackAttachments,
} from "./schema/attachments.js";
import {
  editCollectionSchema,
  newCollectionSchema,
  newCollectionTrackSchema,
} from "./schema/collections.js";
import { editCommentSchema, newCommentSchema } from "./schema/comments.js";
import * as enums from "./schema/enums.js";
import { normaliseRootNote, normaliseScale } from "./schema/musical-key.js";
import {
  editProjectSchema,
  members,
  newProjectSchema,
} from "./schema/projects.js";
import {
  dawCapabilitiesSchema,
  editSessionSchema,
  newSessionSchema,
  sessionStructureSchema,
} from "./schema/sessions.js";
import { sharelinkSnapshotTrackAudios } from "./schema/sharelinks.js";
import { editStatusSchema, newStatusSchema } from "./schema/statuses.js";
import { editTrackSchema, newTrackSchema } from "./schema/tracks.js";
import { tables } from "./tables.js";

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

describe("schema table registry and Wave 3A constraint contracts", () => {
  it("exports every pgTable declared under src/db/schema/*.ts from db/tables.ts", async () => {
    const schemaDir = join(dirname(fileURLToPath(import.meta.url)), "schema");
    const files = readdirSync(schemaDir).filter(
      (file) => file.endsWith(".ts") && !file.endsWith(".test.ts")
    );
    const registeredNames = new Set<string>(
      Object.values(tables)
        .filter((value) => isTable(value))
        .map((table) => getTableName(table))
    );

    const missing: string[] = [];
    for (const file of files) {
      const mod = (await import(join(schemaDir, file))) as Record<
        string,
        unknown
      >;
      for (const [exportName, value] of Object.entries(mod)) {
        if (!isTable(value)) continue;
        const tableName = getTableName(value);
        if (!registeredNames.has(tableName)) {
          missing.push(`${file}:${exportName} (${tableName})`);
        }
      }
    }

    expect(missing).toEqual([]);
  });

  it("enforces NOT NULL on member and attachment foreign keys and drops unused id on sharelinkSnapshotTrackAudios", () => {
    expect(members.userId.notNull).toBe(true);
    expect(members.projectId.notNull).toBe(true);
    expect(sessionAttachments.sessionId.notNull).toBe(true);
    expect(sessionAttachments.assetId.notNull).toBe(true);
    expect(trackAttachments.trackId.notNull).toBe(true);
    expect(trackAttachments.assetId.notNull).toBe(true);
    expect(collectionAttachments.collectionId.notNull).toBe(true);
    expect(collectionAttachments.assetId.notNull).toBe(true);
    expect(projectAttachments.projectId.notNull).toBe(true);
    expect(projectAttachments.assetId.notNull).toBe(true);
    expect("id" in sharelinkSnapshotTrackAudios).toBe(false);
  });

  it("validates comment, status, and collection-track Zod input schemas", () => {
    expect(newCommentSchema.shape).not.toHaveProperty("userId");
    expect(
      newCommentSchema.safeParse({
        targetType: "track",
        targetId: 0,
        content: "hi",
      }).success
    ).toBe(false);
    expect(
      newCommentSchema.safeParse({
        targetType: "track",
        targetId: 1,
        content: "   ",
      }).success
    ).toBe(false);
    expect(
      newCommentSchema.safeParse({
        targetType: "track",
        targetId: 1,
        content: "hi",
        positionMs: -1,
      }).success
    ).toBe(false);
    expect(editCommentSchema.safeParse({ content: "   " }).success).toBe(false);
    expect(
      editCommentSchema.parse({
        content: "  updated  ",
        targetId: 99,
        resolvedAt: "2026-01-01T00:00:00.000Z",
      })
    ).toEqual({ content: "updated" });

    expect(
      newStatusSchema.safeParse({
        name: "   ",
        projectId: 1,
      }).success
    ).toBe(false);
    expect(
      newStatusSchema.safeParse({
        name: "Mixing",
        projectId: 0,
      }).success
    ).toBe(false);
    expect(
      newStatusSchema.safeParse({
        name: "Mixing",
        projectId: 1,
        percentage: 101,
      }).success
    ).toBe(false);
    expect(
      newStatusSchema.safeParse({
        name: "Mixing",
        projectId: 1,
        colourHex: "not-a-hex",
      }).success
    ).toBe(false);
    expect(editStatusSchema.safeParse({ percentage: -5 }).success).toBe(false);
    expect(editStatusSchema.safeParse({ colourHex: "#ZZZ" }).success).toBe(
      false
    );

    expect(
      newCollectionTrackSchema
        .omit({ collectionId: true })
        .safeParse({ trackId: 1, trackNumber: 0 }).success
    ).toBe(false);
    expect(
      newCollectionTrackSchema
        .omit({ collectionId: true })
        .safeParse({ trackId: 1, trackNumber: -2 }).success
    ).toBe(false);
    expect(
      newCollectionTrackSchema
        .omit({ collectionId: true })
        .parse({ trackId: 1, trackNumber: 3 })
    ).toEqual({ trackId: 1, trackNumber: 3 });
  });
});
