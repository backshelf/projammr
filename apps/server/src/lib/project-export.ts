import { csvFile } from "@workspace/session-diff/csv";
import { and, asc, eq, inArray, isNotNull } from "drizzle-orm";
import type { AnyPgColumn, PgTable } from "drizzle-orm/pg-core";
import { getCustomFields } from "../db/queries/custom-fields.js";
import { getLabelsInProject } from "../db/queries/labels.js";
import { getNote } from "../db/queries/notes.js";
import { MAX_PAGE_SIZE, type Paginated } from "../db/queries/pagination.js";
import { getPriorityLevels } from "../db/queries/priority-levels.js";
import { getStatusesInProject } from "../db/queries/statuses.js";
import { db } from "../db/index.js";
import type { BlockDocument } from "../db/schema/base.js";
import { collections, collectionTracks } from "../db/schema/collections.js";
import type { CustomField } from "../db/schema/custom-fields.js";
import { notes } from "../db/schema/notes.js";
import type { Project } from "../db/schema/projects.js";
import { sessions } from "../db/schema/sessions.js";
import { tracks } from "../db/schema/tracks.js";
import { getCollectionsPage } from "../entities/collection/queries.js";
import { getSessionsPage } from "../entities/session/queries.js";
import { getTracksPage } from "../entities/track/queries.js";
import { uniqueEntryName } from "./archive.js";
import { blocksToMarkdown } from "./markdown-blocks.js";
import type { ZipEntry } from "./zip.js";

/** Bumped when `project.json` changes in a way a reader of it must know. */
const EXPORT_VERSION = 1;

type PageOf<T> = (query: {
  page: number;
  pageSize: number;
  sort: string;
  archived: "include";
}) => Promise<Paginated<T>>;

/** Every row a listing holds, archived ones included, oldest first. */
async function everyRow<T>(fetchPage: PageOf<T>): Promise<T[]> {
  const rows: T[] = [];
  for (let page = 1; ; page++) {
    const result = await fetchPage({
      page,
      pageSize: MAX_PAGE_SIZE,
      sort: "id",
      archived: "include",
    });
    rows.push(...result.rows);
    if (result.rows.length < MAX_PAGE_SIZE) return rows;
  }
}

/** Every note document a project's rows of one kind hold, as markdown by row id. */
async function notesByRow(
  table: PgTable & {
    id: AnyPgColumn;
    projectId: AnyPgColumn;
    notes: AnyPgColumn;
  },
  projectId: number
): Promise<Map<number, string>> {
  const rows = (await db
    .select({ id: table.id, notes: table.notes })
    .from(table as PgTable)
    .where(and(eq(table.projectId, projectId), isNotNull(table.notes)))) as {
    id: number;
    notes: BlockDocument;
  }[];
  return new Map(
    rows.map((row) => [row.id, blocksToMarkdown(row.notes, "document")])
  );
}

/** Every track's lyrics as text, by track id, read as `userId` may read them. */
async function lyricsByTrack(
  projectId: number,
  userId: string
): Promise<Map<number, string>> {
  const linked = await db
    .select({ id: notes.id, trackId: tracks.id })
    .from(notes)
    .innerJoin(tracks, eq(tracks.id, notes.trackId))
    .where(eq(tracks.projectId, projectId));
  const lyrics = new Map<number, string>();
  for (const { id, trackId } of linked) {
    const { body } = await getNote(id, userId);
    lyrics.set(trackId, blocksToMarkdown(body, "lyrics"));
  }
  return lyrics;
}

/** Each collection's track ids in running order. */
async function runningOrders(
  collectionIds: number[]
): Promise<Map<number, number[]>> {
  const orders = new Map<number, number[]>();
  if (collectionIds.length === 0) return orders;
  const rows = await db
    .select()
    .from(collectionTracks)
    .where(inArray(collectionTracks.collectionId, collectionIds))
    .orderBy(
      asc(collectionTracks.collectionId),
      asc(collectionTracks.trackNumber),
      asc(collectionTracks.trackId)
    );
  for (const { collectionId, trackId } of rows) {
    orders.set(collectionId, [...(orders.get(collectionId) ?? []), trackId]);
  }
  return orders;
}

type FieldValues = Record<string, string | number | boolean>;

/** A custom value as someone reads it: a select's option by its label. */
function fieldText(field: CustomField, values: FieldValues) {
  const value = values[`cf_${field.id}`];
  return field.type === "select"
    ? (field.options.find((option) => option.id === value)?.label ?? value)
    : value;
}

const listed = (names: readonly string[]) => names.join(", ");
const titles = (rows: readonly { title: string }[]) =>
  listed(rows.map((row) => row.title));
const named = (rows: readonly { name: string }[]) =>
  listed(rows.map((row) => row.name));
/** A title as a file name Windows can unpack too. */
const fileName = (title: string) => `${title.replace(/[<>:"|?*]/g, "_")}.md`;
const stamp = (date: Date | null) => date?.toISOString();

/**
 * A project's catalogue as the files of one zip: `project.json` with
 * everything in the shape the API returns it, a spreadsheet each for tracks,
 * collections, running orders and sets, and each track's lyrics and notes as
 * text. Read as `userId`, who must be a member. It carries no audio, set
 * files, samples, images or comments.
 */
export async function projectExportEntries(
  project: Project,
  userId: string
): Promise<ZipEntry[]> {
  const projectId = project.id;
  const [
    trackRows,
    collectionRows,
    sessionRows,
    statuses,
    priorityLevels,
    labels,
    customFields,
    trackNotes,
    collectionNotes,
    sessionNotes,
    lyrics,
  ] = await Promise.all([
    everyRow((query) =>
      getTracksPage(projectId, { ...query, relation: undefined })
    ),
    everyRow((query) => getCollectionsPage(projectId, query)),
    everyRow((query) => getSessionsPage(projectId, query)),
    getStatusesInProject(projectId),
    getPriorityLevels(projectId),
    getLabelsInProject(projectId),
    getCustomFields(projectId),
    notesByRow(tracks, projectId),
    notesByRow(collections, projectId),
    notesByRow(sessions, projectId),
    lyricsByTrack(projectId, userId),
  ]);
  const orders = await runningOrders(collectionRows.map((row) => row.id));

  const exportedAt = new Date();
  const trackById = new Map(trackRows.map((row) => [row.id, row]));
  const trackFields = customFields.filter((field) => field.kind === "track");
  const collectionFields = customFields.filter(
    (field) => field.kind === "collection"
  );

  const json = {
    version: EXPORT_VERSION,
    exportedAt,
    project: {
      ...project,
      description:
        project.description &&
        blocksToMarkdown(project.description, "document"),
    },
    statuses,
    priorityLevels,
    labels,
    customFields,
    collections: collectionRows.map((row) => ({
      ...row,
      notes: collectionNotes.get(row.id) ?? null,
      tracks: undefined,
      trackIds: orders.get(row.id) ?? [],
    })),
    tracks: trackRows.map((row) => ({
      ...row,
      notes: trackNotes.get(row.id) ?? null,
      lyrics: lyrics.get(row.id) ?? null,
    })),
    sets: sessionRows.map((row) => ({
      ...row,
      notes: sessionNotes.get(row.id) ?? null,
    })),
  };

  const files: [name: string, text: string][] = [
    ["project.json", `${JSON.stringify(json, null, 2)}\n`],
    [
      "tracks.csv",
      csvFile(
        [
          "ID",
          "Title",
          "Artists",
          "Status",
          "Priority",
          "Collections",
          "Labels",
          "Key",
          "BPM",
          "LUFS",
          "ISRC",
          "ISWC",
          "Release date",
          "Explicit",
          ...trackFields.map((field) => field.name),
          "Archived",
          "Created",
          "Updated",
        ],
        trackRows.map((row) => [
          row.id,
          row.title,
          listed(row.artists ?? []),
          row.status?.name,
          row.priority.name,
          titles(row.collections),
          named(row.labels),
          row.key,
          row.bpm,
          row.lufs,
          row.isrc,
          row.iswc,
          row.releaseDate,
          row.explicit,
          ...trackFields.map((field) => fieldText(field, row.fields)),
          row.archivedAt !== null,
          stamp(row.createdAt),
          stamp(row.updatedAt),
        ])
      ),
    ],
    [
      "collections.csv",
      csvFile(
        [
          "ID",
          "Title",
          "Status",
          "Priority",
          "Tracks",
          "Labels",
          "UPC",
          "Release date",
          ...collectionFields.map((field) => field.name),
          "Archived",
          "Created",
          "Updated",
        ],
        collectionRows.map((row) => [
          row.id,
          row.title,
          row.status?.name,
          row.priority.name,
          orders.get(row.id)?.length ?? 0,
          named(row.labels),
          row.upc,
          row.releaseDate,
          ...collectionFields.map((field) => fieldText(field, row.fields)),
          row.archivedAt !== null,
          stamp(row.createdAt),
          stamp(row.updatedAt),
        ])
      ),
    ],
    [
      "running-orders.csv",
      csvFile(
        ["Collection ID", "Collection", "Number", "Track ID", "Track"],
        collectionRows.flatMap((collection) =>
          (orders.get(collection.id) ?? []).map((trackId, index) => [
            collection.id,
            collection.title,
            index + 1,
            trackId,
            trackById.get(trackId)?.title,
          ])
        )
      ),
    ],
    [
      "sets.csv",
      csvFile(
        [
          "ID",
          "Name",
          "Track",
          "Main",
          "DAW",
          "Priority",
          "Labels",
          "Key",
          "Scale",
          "BPM",
          "Tracks",
          "Scenes",
          "File",
          "Last save",
          "Saves",
          "Created",
          "Updated",
        ],
        sessionRows.map((row) => [
          row.id,
          row.name,
          row.track?.title,
          row.main,
          row.dawName ?? row.daw,
          row.priority.name,
          named(row.labels),
          row.rootNote,
          row.scale,
          row.tempo,
          row.tracksCount,
          row.scenesCount,
          row.localFilepath,
          stamp(row.lastSaveAt),
          row.saveCount,
          stamp(row.createdAt),
          stamp(row.updatedAt),
        ])
      ),
    ],
  ];

  for (const [folder, texts] of [
    ["Lyrics", lyrics],
    ["Notes", trackNotes],
  ] as const) {
    const used = new Set<string>();
    for (const [trackId, text] of texts) {
      if (text.trim() === "") continue;
      const title = trackById.get(trackId)?.title ?? `Track ${trackId}`;
      const name = uniqueEntryName(fileName(title), used);
      used.add(name);
      files.push([`${folder}/${name}`, `${text}\n`]);
    }
  }

  const encoder = new TextEncoder();
  return files.map(([name, text]) => ({
    name,
    data: encoder.encode(text),
    modified: exportedAt,
  }));
}
