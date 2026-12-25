import type {
  Artwork,
  SearchResult,
  SearchResultType,
} from "@workspace/api/api";
import { scoreMultiField } from "@/lib/search-scoring";
import { noteTitle } from "@/lib/utils";

export type PaletteStatus = {
  name: string;
  colourHex: string;
  percentage: number;
};

export type PaletteCollectionItem = {
  id: number;
  title: string;
  trackCount: number;
  releaseDate?: string | null;
  status?: PaletteStatus | null;
  artwork?: Artwork | null;
  archived?: boolean;
};

export type PaletteTrackItem = {
  id: number;
  title: string;
  artists?: string[];
  collectionTitle?: string | null;
  bpm?: string | null;
  musicalKey?: string | null;
  status?: PaletteStatus | null;
  archived?: boolean;
  artwork?: Artwork | null;
};

export type PaletteSessionItem = {
  id: number;
  name: string;
  daw?: string;
  trackId: number | null;
  trackTitle?: string | null;
  archived?: boolean;
  artwork?: Artwork | null;
};

type PaletteRepoItem = {
  id: number;
  name: string;
};

export type PaletteNoteItem = {
  id: number;
  title: string;
  preview: string;
  pinned?: boolean;
  track?: {
    id: number;
    title: string;
    projectId: number;
    projectName: string;
  } | null;
};

export type PaletteProjectItem = {
  id: number;
  name: string;
  trackCount: number;
  artwork?: Artwork | null;
};

/**
 * The current project's lightweight summaries and personal notes/projects
 * hydrated into the palette so keystroke 1 resolves locally in 0ms while
 * server search enriches with notes, lyrics, comments, commits, plugins,
 * samples, and typos.
 */
export type PaletteRecents = {
  /** The project these summaries belong to. */
  projectId: number;
  /** Whether the viewer is an editor or above in `projectId`. */
  canEdit: boolean;
  /** Sliced recents for the empty query state. */
  tracks: PaletteTrackItem[];
  sessions: PaletteSessionItem[];
  /** Full lightweight index for 0ms local search (defaults to `tracks`/`sessions` when omitted). */
  collections?: PaletteCollectionItem[];
  indexTracks?: PaletteTrackItem[];
  indexSessions?: PaletteSessionItem[];
  repos?: PaletteRepoItem[];
  notes?: PaletteNoteItem[];
  projects?: PaletteProjectItem[];
};

export const SEARCH_SCOPES = [
  { id: "all", label: "All" },
  { id: "collections", label: "Collections" },
  { id: "tracks", label: "Tracks" },
  { id: "studio", label: "Studio" },
  { id: "notes", label: "Notes & Comments" },
  { id: "files", label: "Files" },
  { id: "commands", label: "Commands & Settings" },
] as const;

export type SearchScopeId = (typeof SEARCH_SCOPES)[number]["id"];

/** Maximum rows per category in the `All` view before showing a "Show all N" row. */
export const ALL_GROUP_CAP = 5;

const STUDIO_TYPES: readonly SearchResultType[] = [
  "session",
  "repo",
  "commit",
  "plugin",
  "sample",
];

const STUDIO_TYPE_ORDER: Record<string, number> = {
  session: 0,
  repo: 1,
  commit: 2,
  plugin: 3,
  sample: 4,
};

const RESULT_TYPE_ORDER: Record<SearchResultType, number> = {
  collection: 0,
  track: 1,
  session: 2,
  repo: 3,
  commit: 4,
  plugin: 5,
  sample: 6,
  comment: 7,
  asset: 8,
};

/** Maps a palette scope pill to the server `types` query param (or `[]` when no server call is needed). */
export function scopeServerTypes(
  scope: SearchScopeId
): readonly SearchResultType[] | undefined {
  switch (scope) {
    case "all":
      return undefined;
    case "collections":
      return ["collection"];
    case "tracks":
      return ["track"];
    case "studio":
      return STUDIO_TYPES;
    case "notes":
      return ["comment"];
    case "files":
      return ["asset"];
    case "commands":
      return [];
  }
}

export function isStudioType(type: SearchResultType): boolean {
  return (
    type === "session" ||
    type === "repo" ||
    type === "commit" ||
    type === "plugin" ||
    type === "sample"
  );
}

/** Unique identity key for deduplicating local + server search results. */
export function searchResultKey(
  result: Pick<SearchResult, "type" | "id"> & { key?: string }
): string {
  return `${result.type}:${result.id}:${result.key ?? ""}`;
}

type LocalSearchHit<T> = {
  item: T;
  score: number;
};

export type LocalSearchOutput = {
  projectResults: SearchResult[];
  notes: LocalSearchHit<PaletteNoteItem>[];
  projects: LocalSearchHit<PaletteProjectItem>[];
};

function trackSubtitle(track: PaletteTrackItem): string {
  const parts = [
    track.artists && track.artists.length > 0 ? track.artists.join(", ") : null,
    track.collectionTitle ?? null,
    track.bpm ? `${track.bpm} BPM` : null,
    track.musicalKey ?? null,
  ].filter((part): part is string => Boolean(part));
  return parts.join(" · ");
}

function collectionSubtitle(collection: PaletteCollectionItem): string {
  const count = `${collection.trackCount} ${collection.trackCount === 1 ? "track" : "tracks"}`;
  const year = collection.releaseDate?.slice(0, 4);
  return year ? `${count} · ${year}` : count;
}

/**
 * Runs 0ms in-memory matching against hydrated summaries so keystroke 1 puts
 * matching Collections, Tracks, Sessions, Repos, Notes, and sibling Projects
 * on screen immediately without waiting for the network debounce.
 */
export function searchLocalIndex(
  recents: PaletteRecents | undefined,
  activeProjectId: number | undefined,
  query: string
): LocalSearchOutput {
  const trimmed = query.trim();
  if (!recents || !trimmed) {
    return { projectResults: [], notes: [], projects: [] };
  }

  const projectResults: SearchResult[] = [];
  const sameProject =
    activeProjectId !== undefined && recents.projectId === activeProjectId;

  if (sameProject) {
    for (const col of recents.collections ?? []) {
      const { score } = scoreMultiField(
        [
          { text: col.title, weight: 1.0, strong: true },
          { text: col.releaseDate?.slice(0, 4), weight: 0.4 },
          { text: col.status?.name, weight: 0.45 },
        ],
        trimmed
      );
      if (score <= 0) continue;
      projectResults.push({
        type: "collection",
        id: col.id,
        title: col.title,
        subtitle: collectionSubtitle(col),
        projectId: activeProjectId,
        matchedField: "title",
        status: col.status ?? null,
        trackCount: col.trackCount,
        image: col.artwork ?? null,
        archived: Boolean(col.archived),
        score: score / 25,
      });
    }

    const tracksSource = recents.indexTracks ?? recents.tracks;
    for (const track of tracksSource) {
      const artistsStr = (track.artists ?? []).join(", ");
      const { score } = scoreMultiField(
        [
          { text: track.title, weight: 1.0, strong: true },
          { text: artistsStr, weight: 0.85, strong: true },
          { text: track.collectionTitle, weight: 0.55 },
          { text: track.status?.name, weight: 0.45 },
          { text: track.musicalKey, weight: 0.45 },
          { text: track.bpm ? `${track.bpm} bpm` : null, weight: 0.45 },
        ],
        trimmed
      );
      if (score <= 0) continue;
      projectResults.push({
        type: "track",
        id: track.id,
        title: track.title,
        subtitle: trackSubtitle(track),
        projectId: activeProjectId,
        matchedField: "title",
        parentTitle: track.collectionTitle ?? undefined,
        status: track.status ?? null,
        artists: track.artists,
        bpm: track.bpm ?? null,
        musicalKey: track.musicalKey ?? null,
        image: track.artwork ?? null,
        archived: Boolean(track.archived),
        score: score / 25,
      });
    }

    const sessionsSource = recents.indexSessions ?? recents.sessions;
    for (const session of sessionsSource) {
      const { score } = scoreMultiField(
        [
          { text: session.name, weight: 1.0, strong: true },
          { text: session.trackTitle, weight: 0.65 },
          { text: session.daw, weight: 0.5 },
        ],
        trimmed
      );
      if (score <= 0) continue;
      const subtitle = [session.daw, session.trackTitle]
        .filter(Boolean)
        .join(" · ");
      projectResults.push({
        type: "session",
        id: session.id,
        title: session.name,
        subtitle,
        projectId: activeProjectId,
        matchedField: "name",
        parentType: session.trackId != null ? "track" : undefined,
        parentId: session.trackId ?? undefined,
        parentTitle: session.trackTitle ?? undefined,
        trackId: session.trackId,
        image: session.artwork ?? null,
        archived: Boolean(session.archived),
        score: score / 25,
      });
    }

    for (const repo of recents.repos ?? []) {
      const { score } = scoreMultiField(
        [{ text: repo.name, weight: 1.0, strong: true }],
        trimmed
      );
      if (score <= 0) continue;
      projectResults.push({
        type: "repo",
        id: repo.id,
        title: repo.name,
        subtitle: "Repository",
        projectId: activeProjectId,
        matchedField: "name",
        image: null,
        archived: false,
        score: score / 25,
      });
    }
  }

  const notes: LocalSearchHit<PaletteNoteItem>[] = [];
  for (const note of recents.notes ?? []) {
    const title = noteTitle(note.title);
    const { score } = scoreMultiField(
      [
        { text: title, weight: 1.0, strong: true },
        { text: note.track?.title, weight: 0.75, strong: true },
        {
          text: note.preview,
          weight: 0.45,
          options: { wordPrefixForShort: true },
        },
      ],
      trimmed
    );
    if (score > 0) {
      notes.push({ item: note, score: score + (note.pinned ? 2 : 0) });
    }
  }
  notes.sort((a, b) => b.score - a.score);

  const projects: LocalSearchHit<PaletteProjectItem>[] = [];
  for (const project of recents.projects ?? []) {
    if (project.id === activeProjectId) continue;
    const { score } = scoreMultiField(
      [{ text: project.name, weight: 1.0, strong: true }],
      trimmed
    );
    if (score > 0) {
      projects.push({ item: project, score });
    }
  }
  projects.sort((a, b) => b.score - a.score);

  return { projectResults, notes, projects };
}

/** A note found by a search, and the line of it that answers when one was read. */
export type NoteHit = LocalSearchHit<PaletteNoteItem> & { line?: string };

/**
 * The notes the local index found, each with the line the server matched in
 * its full text, and then the notes only that full text answers.
 */
export function withNoteLines(
  local: readonly LocalSearchHit<PaletteNoteItem>[],
  notes: readonly PaletteNoteItem[],
  lines: ReadonlyMap<number, string> | null
): NoteHit[] {
  if (!lines) return [...local];
  const found = new Set(local.map(({ item }) => item.id));
  return [
    ...local.map((hit) => {
      const line = lines.get(hit.item.id);
      return line === hit.item.title ? hit : { ...hit, line };
    }),
    ...notes
      .filter((note) => lines.has(note.id) && !found.has(note.id))
      .map((item) => ({ item, score: 0, line: lines.get(item.id) })),
  ];
}

/**
 * Merges 0ms local matches with deep server results by `(type, id, key)`.
 * Server metadata enriches local matches (e.g. lyrics/notes snippets, session
 * counts, updated status), while keeping local matches anchored when scores tie.
 */
export function mergeProjectResults(
  local: readonly SearchResult[],
  remote: readonly SearchResult[]
): SearchResult[] {
  const byKey = new Map<string, SearchResult>();

  for (const item of local) {
    byKey.set(searchResultKey(item), item);
  }

  for (const item of remote) {
    const k = searchResultKey(item);
    const existing = byKey.get(k);
    if (!existing) {
      byKey.set(k, item);
      continue;
    }
    byKey.set(k, {
      ...existing,
      ...item,
      // Keep richer local metadata if server returned empty/null.
      subtitle: item.subtitle || existing.subtitle,
      status: item.status ?? existing.status,
      image: item.image ?? existing.image,
      artists: item.artists?.length ? item.artists : existing.artists,
      bpm: item.bpm ?? existing.bpm,
      musicalKey: item.musicalKey ?? existing.musicalKey,
      score: Math.max(existing.score, item.score),
    });
  }

  return [...byKey.values()].sort(
    (a, b) =>
      Number(a.archived) - Number(b.archived) ||
      RESULT_TYPE_ORDER[a.type] - RESULT_TYPE_ORDER[b.type] ||
      b.score - a.score
  );
}

/** Sorts studio results cleanly: live first, then sessions > repos > commits > plugins > samples, then score. */
export function sortStudioResults(
  results: readonly SearchResult[]
): SearchResult[] {
  return [...results].sort(
    (a, b) =>
      Number(a.archived) - Number(b.archived) ||
      (STUDIO_TYPE_ORDER[a.type] ?? 99) - (STUDIO_TYPE_ORDER[b.type] ?? 99) ||
      b.score - a.score
  );
}
