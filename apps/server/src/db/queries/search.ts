import {
  and,
  desc,
  eq,
  inArray,
  isNotNull,
  ne,
  notInArray,
  type SQL,
  sql,
} from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import { z } from "zod";
import { entityModules } from "../../entities/index.js";
import type { CommentTargetKind, EntityModule } from "../../entities/types.js";
import { blockLines } from "../../lib/block-text.js";
import { formatTimecode } from "../../lib/duration.js";
import { notesMasterKeys } from "../../lib/env.js";
import { openJson, unwrap } from "../../lib/notes-crypto.js";
import { db, type Tx } from "../index.js";
import { sessionArchived } from "./session-archive.js";
import { assets } from "../schema/assets.js";
import { collections, collectionTracks } from "../schema/collections.js";
import { comments } from "../schema/comments.js";
import { commitKindEnum } from "../schema/enums.js";
import { entityLabels, labels } from "../schema/labels.js";
import { notes } from "../schema/notes.js";
import { members, projects } from "../schema/projects.js";
import { branches, commits, repoMachines, repos } from "../schema/repos.js";
import { sessionSamples } from "../schema/session-samples.js";
import { sessions } from "../schema/sessions.js";
import { statuses } from "../schema/statuses.js";
import { trackAudios, tracks } from "../schema/tracks.js";
import { escapeLikeTerm } from "./pagination.js";
import {
  type Artwork,
  artworkJsonFromPath,
  artworkSchema,
  collectionImagePathSql,
  projectImagePathSql,
  sessionImagePathSql,
  trackImagePathSql,
} from "./artwork.js";
import {
  columnMatchesQuery,
  columnsFilterQuery,
  columnSimilaritySql,
  extractSnippet,
  matchingLine,
  queryKeyPrefix,
  queryTempo,
  textMatchBoost,
  tracksArtistsTextSql,
} from "./search-match.js";

/**
 * Similarity floors for `pg_trgm` `%` and `<%` (`word_similarity`). Both are
 * set transaction-locally via `set_config(..., true)` so pooled connections
 * always revert to Postgres defaults.
 */
const SEARCH_SIMILARITY_FLOOR = 0.15;
const SEARCH_WORD_SIMILARITY_FLOOR = 0.35;

/** Single-character queries are supported via word-prefix matching on primary fields. */
const MIN_QUERY_LENGTH = 1;

/** Default per-type cap when querying multiple types together. */
const PER_TYPE_LIMIT = 8;

/**
 * Maximum concurrent database workers a single `searchProject` call may check
 * out at once. Kept well below `DB_POOL_MAX` (default 20) so concurrent
 * searches cannot starve the connection pool.
 */
export const SEARCH_WORKER_CONCURRENCY = 4;

/**
 * Maximum number of track-linked notes scanned and decrypted per `searchTracks`
 * call, ordered by most recently updated tracks first.
 */
export const LINKED_LYRICS_SCAN_LIMIT = 200;

/**
 * Multiplier for SQL row headroom before JS exact/prefix/word-start/recency
 * boosts reorder the head.
 */
const SQL_LIMIT_HEADROOM = 2;

const RECENCY_BOOST = 0.1;
/** Rows newer than this get some fraction of the recency boost; older rows get none. */
const RECENCY_WINDOW_MS = 1000 * 60 * 60 * 24 * 30;

/** Per-field weights: a primary name hit outranks metadata and body hits at equal similarity. */
const TITLE_WEIGHT = 1;
const ARTIST_WEIGHT = 0.85;
const LABEL_WEIGHT = 0.75;
const META_WEIGHT = 0.65;
const IDENTIFIER_WEIGHT = 0.6;
const BODY_WEIGHT = 0.4;

/**
 * Runs `run` with the trigram floors set for its transaction. Without `fuzzy`
 * they are raised to 1, so the same predicates match only what holds the words.
 */
function withSearchThreshold<T>(
  run: (tx: Tx) => Promise<T>,
  existingTx?: Tx,
  fuzzy = true
): Promise<T> {
  if (existingTx) return run(existingTx);
  const similarity = fuzzy ? SEARCH_SIMILARITY_FLOOR : 1;
  const wordSimilarity = fuzzy ? SEARCH_WORD_SIMILARITY_FLOOR : 1;
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select
        set_config('pg_trgm.similarity_threshold', ${String(similarity)}, true),
        set_config('pg_trgm.word_similarity_threshold', ${String(wordSimilarity)}, true)`
    );
    return run(tx);
  });
}

export const searchTypeSchema = z.enum([
  "collection",
  "track",
  "session",
  "repo",
  "commit",
  "plugin",
  "sample",
  "comment",
  "asset",
]);
export type SearchType = z.infer<typeof searchTypeSchema>;

/** The limits a search caller is held to, shared by the REST route and the MCP tool. */
export const MAX_SEARCH_QUERY_LENGTH = 200;
export const MAX_SEARCH_LIMIT = 50;
export const DEFAULT_SEARCH_LIMIT = 20;
export const ALL_SEARCH_TYPES = searchTypeSchema.options;

const SEARCH_TYPE_PRIORITY: Record<SearchType, number> = {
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

const searchResultStatusSchema = z.object({
  name: z.string(),
  colourHex: z.string(),
  percentage: z.number(),
});

export const searchResultSchema = z.object({
  type: searchTypeSchema,
  id: z.number(),
  /** Stable identifier for keyless inventory rows (device name, sample path). */
  key: z.string().optional(),
  title: z.string(),
  subtitle: z.string(),
  projectId: z.number(),
  matchedField: z.string(),
  snippet: z.string().optional(),
  /** Set when the match came from a comment. */
  isComment: z.boolean().optional(),
  /** Destination parent for commits and comments. */
  parentType: z.enum(["project", "collection", "track", "session"]).optional(),
  parentId: z.number().optional(),
  parentTitle: z.string().optional(),
  /** Linked track id for sessions and commits whose session belongs to a track. */
  trackId: z.number().nullable().optional(),
  /** Commit jump metadata for deep-linking straight to the commit diff. */
  saveId: z.number().optional(),
  branch: z.string().optional(),
  commitKind: z.enum(commitKindEnum.enumValues).optional(),
  /** Timecode (ms) and audio version for timecoded audio comments. */
  positionMs: z.number().nullable().optional(),
  audioVersion: z.number().nullable().optional(),
  /** Enriched studio facts for rich list rows. */
  status: searchResultStatusSchema.nullable().optional(),
  artists: z.array(z.string()).optional(),
  bpm: z.string().nullable().optional(),
  musicalKey: z.string().nullable().optional(),
  trackCount: z.number().optional(),
  /** True when any session reports this sample missing from disk. */
  missing: z.boolean().optional(),
  image: artworkSchema.nullable(),
  /** True for an archived track or collection, and for a session, commit, or comment of one. */
  archived: z.boolean(),
  score: z.number(),
});
export type SearchResult = z.infer<typeof searchResultSchema>;

/** Live results before archived ones, each group by score. */
function liveThenScore(a: SearchResult, b: SearchResult): number {
  return Number(a.archived) - Number(b.archived) || b.score - a.score;
}

/** Live before archived, then canonical group priority, then score. */
function liveThenGroupThenScore(a: SearchResult, b: SearchResult): number {
  return (
    Number(a.archived) - Number(b.archived) ||
    SEARCH_TYPE_PRIORITY[a.type] - SEARCH_TYPE_PRIORITY[b.type] ||
    b.score - a.score
  );
}

function recencyBonus(updatedAt: Date | null | undefined): number {
  if (!updatedAt) return 0;
  const age = Date.now() - updatedAt.getTime();
  if (age <= 0) return RECENCY_BOOST;
  if (age >= RECENCY_WINDOW_MS) return 0;
  return RECENCY_BOOST * (1 - age / RECENCY_WINDOW_MS);
}

function formatBpm(value: string | number | null | undefined): string | null {
  if (value == null) return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return null;
  return String(Math.round(n));
}

function formatMusicalKey(
  rootNote: string | null | undefined,
  scale: string | null | undefined,
  detectedKey: string | null | undefined
): string | null {
  if (rootNote) return scale ? `${rootNote} ${scale}` : rootNote;
  return detectedKey ?? null;
}

function pathBasename(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

function pathDirname(path: string): string | undefined {
  const normalized = path.replace(/\\/g, "/");
  const idx = normalized.lastIndexOf("/");
  if (idx <= 0) return undefined;
  return normalized.slice(0, idx);
}

/** Picks the highest-weighted field match and folds in exact/prefix/word/recency boosts. */
function scoreRow<Field extends string>(
  candidates: Array<{
    field: Field;
    weighted: number;
    snippet: string | null;
    isPrimary?: boolean;
  }>,
  primaryValue: string,
  q: string,
  updatedAt: Date | null | undefined
): { matchedField: Field; snippet: string | undefined; score: number } {
  const winner = candidates.reduce((best, c) =>
    c.weighted > best.weighted ? c : best
  );

  const primaryBoost = textMatchBoost(primaryValue, q);
  const score = winner.weighted + primaryBoost + recencyBonus(updatedAt);
  const snippet = winner.isPrimary
    ? undefined
    : extractSnippet(winner.snippet, q);

  return {
    matchedField: winner.field,
    snippet,
    score,
  };
}

function matchedLabelSubquery(
  entityType: "track" | "collection",
  outerIdSql: SQL,
  q: string
): SQL<string | null> {
  return sql<string | null>`(
    select l.name
    from ${entityLabels} el
    inner join ${labels} l on l.id = el.label_id
    where el.entity_type = ${entityType}
      and el.entity_id = ${outerIdSql}
      and ${columnMatchesQuery(sql`l.name`, q, "primary")}
    order by ${columnSimilaritySql(sql`l.name`, q)} desc
    limit 1
  )`;
}

function hasMatchedLabelSql(
  entityType: "track" | "collection",
  outerIdSql: SQL,
  q: string
): SQL {
  return sql`exists (
    select 1
    from ${entityLabels} el
    inner join ${labels} l on l.id = el.label_id
    where el.entity_type = ${entityType}
      and el.entity_id = ${outerIdSql}
      and ${columnMatchesQuery(sql`l.name`, q, "primary")}
  )`;
}

/**
 * One half of the key a track goes by: the half a person gave the track when
 * they gave it a key at all, else the same half of its main session's
 * (`deriveTrackMusicMeta`).
 */
const ownKeyHalf = (half: PgColumn, ofSession: SQL) =>
  sql<
    string | null
  >`case when ${tracks.rootNote} is null and ${tracks.scale} is null then ${ofSession} else ${half} end`;

const OUTER_TRACK_ID = sql`"tracks"."id"`;
const OUTER_COLLECTION_ID = sql`"collections"."id"`;
const OUTER_REPO_ID = sql`"repos"."id"`;

const trackMatchScore = (q: string) => sql<number>`greatest(
  ${columnSimilaritySql(tracks.title, q)} * ${TITLE_WEIGHT},
  ${columnSimilaritySql(tracksArtistsTextSql, q)} * ${ARTIST_WEIGHT},
  ${columnSimilaritySql(tracks.isrc, q)} * ${IDENTIFIER_WEIGHT},
  ${columnSimilaritySql(tracks.iswc, q)} * ${IDENTIFIER_WEIGHT},
  ${columnSimilaritySql(tracks.notesText, q)} * ${BODY_WEIGHT},
  case when ${statusMatches(q)} then ${FACT_SCORE}::float else 0 end
)`;

/** A column of the outer track's main set. */
const mainSessionValue = <T>(column: "tempo" | "root_note" | "scale") =>
  sql<T | null>`(
    select s.${sql.identifier(column)}
    from ${sessions} s
    where s.track_id = ${OUTER_TRACK_ID}
    order by s.main desc, s.updated_at desc
    limit 1
  )`;

/** The tempo and key halves the outer track goes by: its own, else its main set's. */
const ownTempo = sql<
  string | null
>`coalesce(${tracks.tempo}, ${mainSessionValue("tempo")})`;
const ownRootNote = ownKeyHalf(tracks.rootNote, mainSessionValue("root_note"));
const ownScale = ownKeyHalf(tracks.scale, mainSessionValue("scale"));

/** A column of the outer track's primary audio version. */
const primaryAudioValue = <T>(column: "bpm" | "musical_key") =>
  sql<T | null>`(
    select ta.${sql.identifier(column)}
    from ${trackAudios} ta
    where ta.track_id = ${OUTER_TRACK_ID}
    order by ta.is_primary desc, ta.version desc
    limit 1
  )`;

/** Whether the outer track has the tempo `q` names, as its row would print it. */
function trackTempoMatches(q: string): SQL<boolean> {
  const tempo = queryTempo(q);
  if (tempo === null) return sql<boolean>`false`;
  return sql<boolean>`coalesce(round(coalesce(
    ${ownTempo}::numeric, ${primaryAudioValue("bpm")}::numeric
  )) = ${tempo}, false)`;
}

/** Whether the outer track is in the key `q` names, as its row would print it. */
function trackKeyMatches(q: string): SQL<boolean> {
  const key = queryKeyPrefix(q);
  if (key === null) return sql<boolean>`false`;
  return sql<boolean>`coalesce(coalesce(
    ${ownRootNote} || coalesce(' ' || ${ownScale}, ''),
    translate(${primaryAudioValue("musical_key")}, '♯♭', '#b')
  ) ilike ${`${escapeLikeTerm(key)}%`}, false)`;
}

/** Whether a joined status is the one `q` names. Never by trigram: every row in
 *  a status would come along. */
const statusMatches = (q: string): SQL<boolean> =>
  sql<boolean>`coalesce(${columnMatchesQuery(statuses.name, q, "body")}, false)`;

/** What a match on a fact the row already prints scores: under any title match. */
const FACT_SCORE = 0.7 * META_WEIGHT;

async function searchLinkedTrackLyrics(
  tx: Tx,
  projectId: number,
  q: string,
  excludeTrackIds: Set<number>,
  limit: number
): Promise<SearchResult[]> {
  if (q.trim().length < 2) return [];

  // Exclude tracks already matched directly in SQL, and cap the notes opened to
  // those of the most recently updated tracks before hydrating matches.
  const whereConditions = [
    eq(tracks.projectId, projectId),
    isNotNull(notes.trackId),
  ];
  if (excludeTrackIds.size > 0) {
    whereConditions.push(notInArray(tracks.id, [...excludeTrackIds]));
  }

  const candidates = await tx
    .select({
      trackId: tracks.id,
      archivedAt: tracks.archivedAt,
      updatedAt: tracks.updatedAt,
      keyScope: notes.keyScope,
      keyVersion: notes.keyVersion,
      wrappedKey: notes.wrappedKey,
      body: notes.body,
    })
    .from(notes)
    .innerJoin(tracks, eq(tracks.id, notes.trackId))
    .where(and(...whereConditions))
    .orderBy(desc(tracks.updatedAt))
    .limit(LINKED_LYRICS_SCAN_LIMIT);

  const matched: {
    trackId: number;
    snippet: string | undefined;
    archived: boolean;
    score: number;
  }[] = [];
  for (const row of candidates) {
    let lines: string[];
    try {
      lines = blockLines(openJson(unwrap(notesMasterKeys, row), row.body));
    } catch {
      continue;
    }

    const line = matchingLine(lines, q);
    if (line === null) continue;

    matched.push({
      trackId: row.trackId,
      snippet: extractSnippet(line, q),
      archived: row.archivedAt != null,
      score:
        BODY_WEIGHT * 0.9 +
        textMatchBoost(lines.find(Boolean) ?? "", q) * 0.35 +
        recencyBonus(row.updatedAt),
    });
  }

  if (matched.length === 0) return [];
  const top = matched
    .sort(
      (a, b) => Number(a.archived) - Number(b.archived) || b.score - a.score
    )
    .slice(0, limit);
  const topIds = top.map((m) => m.trackId);

  const { rows: hydrated } = await tx.execute<{
    trackId: number;
    title: string;
    artists: string[];
    statusName: string | null;
    statusColour: string | null;
    statusPct: number | null;
    firstCollectionTitle: string | null;
    ownTempo: string | null;
    ownRootNote: string | null;
    ownScale: string | null;
    detectedBpm: number | null;
    detectedKey: string | null;
    image: Artwork | null;
  }>(sql`
    select
      ${tracks.id} as "trackId",
      ${tracks.title} as "title",
      ${tracks.artists} as "artists",
      ${statuses.name} as "statusName",
      ${statuses.colourHex} as "statusColour",
      ${statuses.percentage} as "statusPct",
      first_collection.title as "firstCollectionTitle",
      coalesce(${tracks.tempo}, main_session.tempo) as "ownTempo",
      ${ownKeyHalf(tracks.rootNote, sql`main_session.root_note`)} as "ownRootNote",
      ${ownKeyHalf(tracks.scale, sql`main_session.scale`)} as "ownScale",
      primary_audio.bpm as "detectedBpm",
      primary_audio.musical_key as "detectedKey",
      ${artworkJsonFromPath(
        trackImagePathSql(tracks.image, tracks.id, tracks.projectId)
      )} as "image"
    from ${tracks}
    left join ${statuses} on ${tracks.statusId} = ${statuses.id}
    left join lateral (
      select c.title
      from ${collectionTracks} ct
      inner join ${collections} c on c.id = ct.collection_id
      where ct.track_id = ${tracks.id}
      order by ct.collection_id asc
      limit 1
    ) first_collection on true
    left join lateral (
      select s.tempo, s.root_note, s.scale
      from ${sessions} s
      where s.track_id = ${tracks.id}
      order by s.main desc, s.updated_at desc
      limit 1
    ) main_session on true
    left join lateral (
      select ta.bpm, ta.musical_key
      from ${trackAudios} ta
      where ta.track_id = ${tracks.id}
      order by ta.is_primary desc, ta.version desc
      limit 1
    ) primary_audio on true
    where ${inArray(tracks.id, topIds)}
  `);

  const byId = new Map(hydrated.map((row) => [row.trackId, row]));
  const hits: SearchResult[] = [];
  for (const match of top) {
    const row = byId.get(match.trackId);
    if (!row) continue;

    const bpm = formatBpm(row.ownTempo ?? row.detectedBpm);
    const musicalKey = formatMusicalKey(
      row.ownRootNote,
      row.ownScale,
      row.detectedKey
    );
    const subtitleParts = [
      row.artists.length > 0 ? row.artists.join(", ") : null,
      row.firstCollectionTitle,
      bpm ? `${bpm} BPM` : null,
      musicalKey,
    ].filter((part): part is string => Boolean(part));

    hits.push({
      type: "track",
      id: row.trackId,
      title: row.title,
      subtitle: subtitleParts.join(" · "),
      projectId,
      matchedField: "lyrics",
      snippet: match.snippet,
      parentTitle: row.firstCollectionTitle ?? undefined,
      status:
        row.statusName && row.statusColour != null && row.statusPct != null
          ? {
              name: row.statusName,
              colourHex: row.statusColour,
              percentage: row.statusPct,
            }
          : null,
      artists: row.artists,
      bpm,
      musicalKey,
      image: row.image,
      archived: match.archived,
      score: match.score,
    });
  }

  return hits;
}

export async function searchTracks(
  projectId: number,
  q: string,
  limit: number = PER_TYPE_LIMIT,
  existingTx?: Tx
): Promise<SearchResult[]> {
  return withSearchThreshold(async (tx) => {
    const labelHitSql = matchedLabelSubquery("track", OUTER_TRACK_ID, q);
    const rows = await tx
      .select({
        id: tracks.id,
        title: tracks.title,
        artists: tracks.artists,
        isrc: tracks.isrc,
        iswc: tracks.iswc,
        notesText: tracks.notesText,
        updatedAt: tracks.updatedAt,
        archivedAt: tracks.archivedAt,
        projectId: tracks.projectId,
        statusName: statuses.name,
        statusColour: statuses.colourHex,
        statusPct: statuses.percentage,
        firstCollectionTitle: sql<string | null>`(
          select c.title
          from ${collectionTracks} ct
          inner join ${collections} c on c.id = ct.collection_id
          where ct.track_id = ${OUTER_TRACK_ID}
          order by ct.collection_id asc
          limit 1
        )`,
        ownTempo,
        ownRootNote,
        ownScale,
        detectedBpm: primaryAudioValue<number>("bpm"),
        detectedKey: primaryAudioValue<string>("musical_key"),
        matchedLabel: labelHitSql,
        statusHit: statusMatches(q),
        tempoHit: trackTempoMatches(q),
        keyHit: trackKeyMatches(q),
        simTitle: columnSimilaritySql(tracks.title, q),
        simArtists: columnSimilaritySql(tracksArtistsTextSql, q),
        simIsrc: columnSimilaritySql(tracks.isrc, q),
        simIswc: columnSimilaritySql(tracks.iswc, q),
        simNotes: columnSimilaritySql(tracks.notesText, q),
        image: artworkJsonFromPath(
          trackImagePathSql(tracks.image, tracks.id, tracks.projectId)
        ),
      })
      .from(tracks)
      .leftJoin(statuses, eq(tracks.statusId, statuses.id))
      .where(
        and(
          eq(tracks.projectId, projectId),
          sql`(
            ${columnMatchesQuery(tracks.title, q, "primary")} or
            ${columnMatchesQuery(tracksArtistsTextSql, q, "primary")} or
            ${columnMatchesQuery(tracks.isrc, q, "primary")} or
            ${columnMatchesQuery(tracks.iswc, q, "primary")} or
            ${columnMatchesQuery(tracks.notesText, q, "body")} or
            ${hasMatchedLabelSql("track", OUTER_TRACK_ID, q)} or
            ${statusMatches(q)} or
            ${trackTempoMatches(q)} or
            ${trackKeyMatches(q)}
          )`
        )
      )
      .orderBy(
        sql`${tracks.archivedAt} is not null`,
        desc(trackMatchScore(q)),
        desc(tracks.updatedAt)
      )
      .limit(limit * SQL_LIMIT_HEADROOM);

    const directResults: SearchResult[] = rows.map((row) => {
      const artistsStr = row.artists.join(", ");
      const labelWeighted = row.matchedLabel
        ? (0.6 + textMatchBoost(row.matchedLabel, q) * 0.25) * LABEL_WEIGHT
        : 0;
      const { matchedField, snippet, score } = scoreRow(
        [
          {
            field: "title",
            weighted: row.simTitle * TITLE_WEIGHT,
            snippet: row.title,
            isPrimary: true,
          },
          {
            field: "artists",
            weighted:
              (row.simArtists + textMatchBoost(artistsStr, q) * 0.35) *
              ARTIST_WEIGHT,
            snippet: artistsStr || null,
          },
          {
            field: "label",
            weighted: labelWeighted,
            snippet: row.matchedLabel ? `#${row.matchedLabel}` : null,
          },
          {
            field: "status",
            weighted: row.statusHit ? FACT_SCORE : 0,
            snippet: null,
          },
          {
            field: "tempo",
            weighted: row.tempoHit ? FACT_SCORE : 0,
            snippet: null,
          },
          {
            field: "key",
            weighted: row.keyHit ? FACT_SCORE : 0,
            snippet: null,
          },
          {
            field: "isrc",
            weighted: row.simIsrc * IDENTIFIER_WEIGHT,
            snippet: row.isrc,
          },
          {
            field: "iswc",
            weighted: row.simIswc * IDENTIFIER_WEIGHT,
            snippet: row.iswc,
          },
          {
            field: "notes",
            weighted: row.simNotes * BODY_WEIGHT,
            snippet: row.notesText,
          },
        ],
        row.title,
        q,
        row.updatedAt
      );

      const bpm = formatBpm(row.ownTempo ?? row.detectedBpm);
      const musicalKey = formatMusicalKey(
        row.ownRootNote,
        row.ownScale,
        row.detectedKey
      );
      const subtitleParts = [
        artistsStr || null,
        row.firstCollectionTitle,
        bpm ? `${bpm} BPM` : null,
        musicalKey,
      ].filter((part): part is string => Boolean(part));

      return {
        type: "track" as const,
        id: row.id,
        title: row.title,
        subtitle: subtitleParts.join(" · "),
        projectId: row.projectId,
        matchedField,
        // Don't repeat artist name as snippet when it is already shown in subtitle.
        snippet: matchedField === "artists" ? undefined : snippet,
        parentTitle: row.firstCollectionTitle ?? undefined,
        status:
          row.statusName && row.statusColour != null && row.statusPct != null
            ? {
                name: row.statusName,
                colourHex: row.statusColour,
                percentage: row.statusPct,
              }
            : null,
        artists: row.artists,
        bpm,
        musicalKey,
        image: row.image,
        archived: row.archivedAt != null,
        score,
      };
    });

    const directIds = new Set(directResults.map((r) => r.id));
    const lyricsHits = await searchLinkedTrackLyrics(
      tx,
      projectId,
      q,
      directIds,
      limit
    );

    return [...directResults, ...lyricsHits]
      .sort(liveThenScore)
      .slice(0, limit);
  }, existingTx);
}

const collectionMatchScore = (q: string) => sql<number>`greatest(
  ${columnSimilaritySql(collections.title, q)} * ${TITLE_WEIGHT},
  ${columnSimilaritySql(collections.upc, q)} * ${IDENTIFIER_WEIGHT},
  ${columnSimilaritySql(collections.notesText, q)} * ${BODY_WEIGHT}
)`;

async function searchCollections(
  projectId: number,
  q: string,
  limit: number = PER_TYPE_LIMIT,
  existingTx?: Tx
): Promise<SearchResult[]> {
  const rows = await withSearchThreshold(
    (tx) =>
      tx
        .select({
          id: collections.id,
          title: collections.title,
          upc: collections.upc,
          releaseDate: collections.releaseDate,
          notesText: collections.notesText,
          updatedAt: collections.updatedAt,
          archivedAt: collections.archivedAt,
          projectId: collections.projectId,
          statusName: statuses.name,
          statusColour: statuses.colourHex,
          statusPct: statuses.percentage,
          trackCount: sql<number>`(
            select count(*)::int
            from ${collectionTracks} ct
            where ct.collection_id = ${OUTER_COLLECTION_ID}
          )`,
          matchedLabel: matchedLabelSubquery(
            "collection",
            OUTER_COLLECTION_ID,
            q
          ),
          statusHit: statusMatches(q),
          simTitle: columnSimilaritySql(collections.title, q),
          simUpc: columnSimilaritySql(collections.upc, q),
          simNotes: columnSimilaritySql(collections.notesText, q),
          image: artworkJsonFromPath(
            collectionImagePathSql(collections.image, collections.projectId)
          ),
        })
        .from(collections)
        .leftJoin(statuses, eq(collections.statusId, statuses.id))
        .where(
          and(
            eq(collections.projectId, projectId),
            sql`(
              ${columnMatchesQuery(collections.title, q, "primary")} or
              ${columnMatchesQuery(collections.upc, q, "primary")} or
              ${columnMatchesQuery(collections.notesText, q, "body")} or
              ${hasMatchedLabelSql("collection", OUTER_COLLECTION_ID, q)} or
              ${statusMatches(q)}
            )`
          )
        )
        .orderBy(
          sql`${collections.archivedAt} is not null`,
          desc(collectionMatchScore(q)),
          desc(collections.updatedAt)
        )
        .limit(limit * SQL_LIMIT_HEADROOM),
    existingTx
  );

  return rows
    .map((row) => {
      const labelWeighted = row.matchedLabel
        ? (0.6 + textMatchBoost(row.matchedLabel, q) * 0.25) * LABEL_WEIGHT
        : 0;
      const { matchedField, snippet, score } = scoreRow(
        [
          {
            field: "title",
            weighted: row.simTitle * TITLE_WEIGHT,
            snippet: row.title,
            isPrimary: true,
          },
          {
            field: "label",
            weighted: labelWeighted,
            snippet: row.matchedLabel ? `#${row.matchedLabel}` : null,
          },
          {
            field: "status",
            weighted: row.statusHit ? FACT_SCORE : 0,
            snippet: null,
          },
          {
            field: "upc",
            weighted: row.simUpc * IDENTIFIER_WEIGHT,
            snippet: row.upc,
          },
          {
            field: "notes",
            weighted: row.simNotes * BODY_WEIGHT,
            snippet: row.notesText,
          },
        ],
        row.title,
        q,
        row.updatedAt
      );

      const year = row.releaseDate?.slice(0, 4);
      const countText = `${row.trackCount} ${row.trackCount === 1 ? "track" : "tracks"}`;
      const subtitle = year ? `${countText} · ${year}` : countText;

      return {
        type: "collection" as const,
        id: row.id,
        title: row.title,
        subtitle,
        projectId: row.projectId,
        matchedField,
        snippet,
        status:
          row.statusName && row.statusColour != null && row.statusPct != null
            ? {
                name: row.statusName,
                colourHex: row.statusColour,
                percentage: row.statusPct,
              }
            : null,
        trackCount: row.trackCount,
        image: row.image,
        archived: row.archivedAt != null,
        score,
      };
    })
    .sort(liveThenScore)
    .slice(0, limit);
}

const sessionMatchScore = (q: string) => sql<number>`greatest(
  ${columnSimilaritySql(sessions.name, q)} * ${TITLE_WEIGHT},
  ${columnSimilaritySql(sessions.dawName, q)} * ${META_WEIGHT},
  ${columnSimilaritySql(sessions.daw, q)} * ${META_WEIGHT},
  ${columnSimilaritySql(sessions.localFilepath, q)} * ${IDENTIFIER_WEIGHT},
  ${columnSimilaritySql(sessions.notesText, q)} * ${BODY_WEIGHT}
)`;

async function searchSessions(
  projectId: number,
  q: string,
  limit: number = PER_TYPE_LIMIT,
  existingTx?: Tx
): Promise<SearchResult[]> {
  const rows = await withSearchThreshold(
    (tx) =>
      tx
        .select({
          id: sessions.id,
          name: sessions.name,
          daw: sessions.daw,
          dawName: sessions.dawName,
          trackId: sessions.trackId,
          trackTitle: tracks.title,
          tempo: sessions.tempo,
          rootNote: sessions.rootNote,
          scale: sessions.scale,
          localFilepath: sessions.localFilepath,
          notesText: sessions.notesText,
          updatedAt: sessions.updatedAt,
          archived: sessionArchived,
          projectId: sessions.projectId,
          simName: columnSimilaritySql(sessions.name, q),
          simDawName: columnSimilaritySql(sessions.dawName, q),
          simDaw: columnSimilaritySql(sessions.daw, q),
          simFilepath: columnSimilaritySql(sessions.localFilepath, q),
          simNotes: columnSimilaritySql(sessions.notesText, q),
          image: artworkJsonFromPath(
            sessionImagePathSql(sessions.trackId, sessions.projectId)
          ),
        })
        .from(sessions)
        .leftJoin(tracks, eq(sessions.trackId, tracks.id))
        .where(
          and(
            eq(sessions.projectId, projectId),
            sql`(
              ${columnMatchesQuery(sessions.name, q, "primary")} or
              ${columnMatchesQuery(sessions.dawName, q, "primary")} or
              ${columnMatchesQuery(sessions.daw, q, "primary")} or
              ${columnMatchesQuery(sessions.localFilepath, q, "primary")} or
              ${columnMatchesQuery(sessions.notesText, q, "body")}
            )`
          )
        )
        .orderBy(
          sessionArchived,
          desc(sessionMatchScore(q)),
          desc(sessions.updatedAt)
        )
        .limit(limit * SQL_LIMIT_HEADROOM),
    existingTx
  );

  return rows
    .map((row) => {
      const dawLabel = row.dawName || row.daw;
      const { matchedField, snippet, score } = scoreRow(
        [
          {
            field: "name",
            weighted: row.simName * TITLE_WEIGHT,
            snippet: row.name,
            isPrimary: true,
          },
          {
            field: "daw",
            weighted: Math.max(row.simDawName, row.simDaw) * META_WEIGHT,
            snippet: dawLabel,
          },
          {
            field: "localFilepath",
            weighted: row.simFilepath * IDENTIFIER_WEIGHT,
            snippet: row.localFilepath,
          },
          {
            field: "notes",
            weighted: row.simNotes * BODY_WEIGHT,
            snippet: row.notesText,
          },
        ],
        row.name,
        q,
        row.updatedAt
      );

      const bpm = formatBpm(row.tempo);
      const musicalKey = formatMusicalKey(row.rootNote, row.scale, null);
      const subtitleParts = [
        dawLabel,
        row.trackTitle,
        bpm ? `${bpm} BPM` : null,
        musicalKey,
      ].filter((part): part is string => Boolean(part));

      return {
        type: "session" as const,
        id: row.id,
        title: row.name,
        subtitle: subtitleParts.join(" · "),
        projectId: row.projectId,
        matchedField,
        snippet: matchedField === "daw" ? undefined : snippet,
        parentType: row.trackId != null ? ("track" as const) : undefined,
        parentId: row.trackId ?? undefined,
        parentTitle: row.trackTitle ?? undefined,
        trackId: row.trackId,
        bpm,
        musicalKey,
        image: row.image,
        archived: row.archived,
        score,
      };
    })
    .sort(liveThenScore)
    .slice(0, limit);
}

async function searchRepos(
  projectId: number,
  q: string,
  limit: number = PER_TYPE_LIMIT,
  existingTx?: Tx
): Promise<SearchResult[]> {
  const matchedPathSql = sql<string | null>`(
    select rm.local_path
    from ${repoMachines} rm
    where rm.repo_id = ${OUTER_REPO_ID}
      and ${columnMatchesQuery(sql`rm.local_path`, q, "primary")}
    order by ${columnSimilaritySql(sql`rm.local_path`, q)} desc
    limit 1
  )`;

  const rows = await withSearchThreshold(
    (tx) =>
      tx
        .select({
          id: repos.id,
          name: repos.name,
          updatedAt: repos.updatedAt,
          lastPushAt: repos.lastPushAt,
          projectId: repos.projectId,
          sessionCount: sql<number>`(
            select count(*)::int
            from ${sessions} s
            where s.repo_id = ${OUTER_REPO_ID}
          )`,
          matchedPath: matchedPathSql,
          simName: columnSimilaritySql(repos.name, q),
        })
        .from(repos)
        .where(
          and(
            eq(repos.projectId, projectId),
            sql`(
              ${columnMatchesQuery(repos.name, q, "primary")} or
              exists (
                select 1 from ${repoMachines} rm
                where rm.repo_id = ${OUTER_REPO_ID}
                  and ${columnMatchesQuery(sql`rm.local_path`, q, "primary")}
              )
            )`
          )
        )
        .orderBy(
          desc(columnSimilaritySql(repos.name, q)),
          desc(repos.updatedAt)
        )
        .limit(limit * SQL_LIMIT_HEADROOM),
    existingTx
  );

  return rows
    .map((row) => {
      const pathWeighted = row.matchedPath
        ? (0.5 + textMatchBoost(row.matchedPath, q) * 0.25) * IDENTIFIER_WEIGHT
        : 0;
      const { matchedField, snippet, score } = scoreRow(
        [
          {
            field: "name",
            weighted: row.simName * TITLE_WEIGHT,
            snippet: row.name,
            isPrimary: true,
          },
          {
            field: "localPath",
            weighted: pathWeighted,
            snippet: row.matchedPath,
          },
        ],
        row.name,
        q,
        row.lastPushAt ?? row.updatedAt
      );

      return {
        type: "repo" as const,
        id: row.id,
        title: row.name,
        subtitle: `${row.sessionCount} ${row.sessionCount === 1 ? "set" : "sets"}`,
        projectId: row.projectId,
        matchedField,
        snippet,
        image: null,
        archived: false,
        score,
      };
    })
    .sort(liveThenScore)
    .slice(0, limit);
}

const commitMatchScore = (q: string) => sql<number>`greatest(
  ${columnSimilaritySql(commits.message, q)} * ${TITLE_WEIGHT},
  ${columnSimilaritySql(branches.name, q)} * ${LABEL_WEIGHT},
  ${columnSimilaritySql(commits.machineName, q)} * ${META_WEIGHT}
)`;

async function searchCommits(
  projectId: number,
  q: string,
  limit: number = PER_TYPE_LIMIT,
  existingTx?: Tx
): Promise<SearchResult[]> {
  const rows = await withSearchThreshold(
    (tx) =>
      tx
        .select({
          id: commits.id,
          message: commits.message,
          saveId: commits.saveId,
          kind: commits.kind,
          committedAt: commits.committedAt,
          machineName: commits.machineName,
          sessionId: commits.sessionId,
          sessionName: sessions.name,
          trackId: sessions.trackId,
          branchName: branches.name,
          archived: sessionArchived,
          simMessage: columnSimilaritySql(commits.message, q),
          simBranch: columnSimilaritySql(branches.name, q),
          simMachine: columnSimilaritySql(commits.machineName, q),
        })
        .from(commits)
        .innerJoin(sessions, eq(commits.sessionId, sessions.id))
        .innerJoin(branches, eq(commits.branchId, branches.id))
        .where(
          and(
            eq(sessions.projectId, projectId),
            sql`(
              ${columnMatchesQuery(commits.message, q, "primary")} or
              ${columnMatchesQuery(branches.name, q, "primary")} or
              ${columnMatchesQuery(commits.machineName, q, "primary")}
            )`
          )
        )
        .orderBy(
          sessionArchived,
          desc(commitMatchScore(q)),
          desc(commits.committedAt)
        )
        .limit(limit * SQL_LIMIT_HEADROOM),
    existingTx
  );

  return rows
    .map((row) => {
      const { matchedField, snippet, score } = scoreRow(
        [
          {
            field: "message",
            weighted: row.simMessage * TITLE_WEIGHT,
            snippet: row.message,
            isPrimary: true,
          },
          {
            field: "branch",
            weighted: row.simBranch * LABEL_WEIGHT,
            snippet: row.branchName,
          },
          {
            field: "machine",
            weighted: row.simMachine * META_WEIGHT,
            snippet: row.machineName,
          },
        ],
        row.message,
        q,
        row.committedAt
      );

      const subtitle = [row.branchName, row.sessionName]
        .filter(Boolean)
        .join(" · ");

      return {
        type: "commit" as const,
        id: row.id,
        title: row.message,
        subtitle,
        projectId,
        matchedField,
        snippet: matchedField === "branch" ? undefined : snippet,
        parentType: "session" as const,
        parentId: row.sessionId,
        parentTitle: row.sessionName,
        trackId: row.trackId,
        saveId: row.saveId,
        branch: row.branchName,
        commitKind: row.kind,
        image: null,
        archived: row.archived,
        score,
      };
    })
    .sort(liveThenScore)
    .slice(0, limit);
}

async function searchPlugins(
  projectId: number,
  q: string,
  limit: number = PER_TYPE_LIMIT,
  existingTx?: Tx
): Promise<SearchResult[]> {
  const { rows } = await withSearchThreshold(
    (tx) =>
      tx.execute<{
        name: string;
        sessions: number | string;
        host: string | null;
        manufacturer: string | null;
        sim_name: number;
        sim_manufacturer: number;
      }>(sql`
        with devices as (
          select
            d as name,
            count(distinct s.id)::int as sessions,
            max(p.value ->> 'host') as host,
            max(p.value ->> 'manufacturer') as manufacturer
          from ${sessions} s
          cross join lateral jsonb_array_elements(s.structure -> 'tracks') t
          cross join lateral jsonb_array_elements_text(t -> 'devices') d
          left join lateral (select s.structure -> 'plugins' -> d as value) p on true
          where s.project_id = ${projectId}
            and jsonb_typeof(s.structure -> 'tracks') = 'array'
          group by d
        )
        select
          name,
          sessions,
          host,
          manufacturer,
          ${columnSimilaritySql(sql`name`, q)} as sim_name,
          ${columnSimilaritySql(sql`manufacturer`, q)} as sim_manufacturer
        from devices
        where ${columnMatchesQuery(sql`name`, q, "primary")}
           or ${columnMatchesQuery(sql`manufacturer`, q, "primary")}
        order by greatest(
          ${columnSimilaritySql(sql`name`, q)} * ${TITLE_WEIGHT},
          ${columnSimilaritySql(sql`manufacturer`, q)} * ${META_WEIGHT}
        ) desc, sessions desc, name asc
        limit ${limit * SQL_LIMIT_HEADROOM}
      `),
    existingTx
  );

  return rows
    .map((row) => {
      const name = String(row.name);
      const sessionCount = Number(row.sessions);
      const { matchedField, score } = scoreRow(
        [
          {
            field: "name",
            weighted: Number(row.sim_name) * TITLE_WEIGHT,
            snippet: name,
            isPrimary: true,
          },
          {
            field: "manufacturer",
            weighted: Number(row.sim_manufacturer) * META_WEIGHT,
            snippet: row.manufacturer,
          },
        ],
        name,
        q,
        null
      );

      const origin = row.manufacturer
        ? row.manufacturer
        : row.host
          ? row.host.toUpperCase()
          : "Built-in";
      const subtitle = `${origin} · ${sessionCount} ${sessionCount === 1 ? "set" : "sets"}`;

      return {
        type: "plugin" as const,
        id: 0,
        key: name,
        title: name,
        subtitle,
        projectId,
        matchedField,
        image: null,
        archived: false,
        score,
      };
    })
    .sort(liveThenScore)
    .slice(0, limit);
}

async function searchSamples(
  projectId: number,
  q: string,
  limit: number = PER_TYPE_LIMIT,
  existingTx?: Tx
): Promise<SearchResult[]> {
  const { rows } = await withSearchThreshold(
    (tx) =>
      tx.execute<{
        path: string;
        sessions: number | string;
        missing: boolean;
        updated_at: Date;
        sim_path: number;
      }>(sql`
        select
          ss.path,
          count(distinct ss.session_id)::int as sessions,
          bool_or(ss.status = 'missing') as missing,
          max(s.updated_at) AT TIME ZONE 'UTC' as updated_at,
          ${columnSimilaritySql(sql`ss.path`, q)} as sim_path
        from ${sessionSamples} ss
        inner join ${sessions} s on s.id = ss.session_id
        where ss.project_id = ${projectId}
          and ${columnMatchesQuery(sql`ss.path`, q, "primary")}
        group by ss.path
        order by ${columnSimilaritySql(sql`ss.path`, q)} desc, sessions desc, ss.path asc
        limit ${limit * SQL_LIMIT_HEADROOM}
      `),
    existingTx
  );

  return rows
    .map((row) => {
      const base = pathBasename(row.path);
      const dir = pathDirname(row.path);
      const sessionCount = Number(row.sessions);
      const { matchedField, score } = scoreRow(
        [
          {
            field: "path",
            weighted: Number(row.sim_path) * TITLE_WEIGHT,
            snippet: row.path,
            isPrimary: true,
          },
        ],
        base,
        q,
        row.updated_at ? new Date(row.updated_at) : null
      );

      const subtitle = [
        `${sessionCount} ${sessionCount === 1 ? "set" : "sets"}`,
        dir,
      ]
        .filter(Boolean)
        .join(" · ");

      return {
        type: "sample" as const,
        id: 0,
        key: row.path,
        title: base,
        subtitle,
        projectId,
        matchedField,
        missing: Boolean(row.missing),
        image: null,
        archived: false,
        score,
      };
    })
    .sort(liveThenScore)
    .slice(0, limit);
}

async function searchAssets(
  projectId: number,
  q: string,
  limit: number = PER_TYPE_LIMIT,
  existingTx?: Tx
): Promise<SearchResult[]> {
  const rows = await withSearchThreshold(
    (tx) =>
      tx
        .select({
          id: assets.id,
          name: assets.name,
          type: assets.type,
          updatedAt: assets.updatedAt,
          projectId: assets.projectId,
          simName: columnSimilaritySql(assets.name, q),
          simType: columnSimilaritySql(assets.type, q),
        })
        .from(assets)
        .where(
          and(
            eq(assets.projectId, projectId),
            sql`(
              ${columnMatchesQuery(assets.name, q, "primary")} or
              ${columnMatchesQuery(assets.type, q, "primary")}
            )`
          )
        )
        .orderBy(
          desc(
            sql<number>`greatest(
              ${columnSimilaritySql(assets.name, q)} * ${TITLE_WEIGHT},
              ${columnSimilaritySql(assets.type, q)} * ${META_WEIGHT}
            )`
          ),
          desc(assets.updatedAt)
        )
        .limit(limit * SQL_LIMIT_HEADROOM),
    existingTx
  );

  return rows
    .map((row) => {
      const { matchedField, score } = scoreRow(
        [
          {
            field: "name",
            weighted: row.simName * TITLE_WEIGHT,
            snippet: row.name,
            isPrimary: true,
          },
          {
            field: "type",
            weighted: row.simType * META_WEIGHT,
            snippet: row.type,
          },
        ],
        row.name,
        q,
        row.updatedAt
      );

      return {
        type: "asset" as const,
        id: row.id,
        title: row.name,
        subtitle: row.type,
        projectId: row.projectId,
        matchedField,
        image: null,
        archived: false,
        score,
      };
    })
    .sort(liveThenScore)
    .slice(0, limit);
}

function commentParents(): (EntityModule & { commentSearchImagePath: SQL })[] {
  return entityModules().filter(
    (m): m is EntityModule & { commentSearchImagePath: SQL } =>
      m.commentSearchImagePath != null
  );
}

const titleKey = (kind: string) => `${kind}Title`;
const imageKey = (kind: string) => `${kind}Image`;

type CommentSearchRow = {
  id: number;
  targetType: CommentTargetKind;
  targetId: number;
  content: string;
  positionMs: number | null;
  updatedAt: Date;
  audioTrackId: number | null;
  audioVersion: number | null;
  projectTitle: string | null;
  projectImage: SearchResult["image"];
  simContent: number;
  trackArchivedAt: Date | null;
  collectionArchivedAt: Date | null;
  sessionArchived: boolean;
} & Record<string, unknown>;

/**
 * Searches comments across all target types (project, collection, track,
 * session, and track_audio) within `projectId`. Returns `type: "comment"` rows
 * carrying their destination parent metadata and optional audio timecode/version.
 */
export async function searchComments(
  projectId: number,
  q: string,
  limit: number = PER_TYPE_LIMIT,
  existingTx?: Tx
): Promise<SearchResult[]> {
  const parents = commentParents();

  const selection: Record<string, PgColumn | SQL> = {
    id: comments.id,
    targetType: comments.targetType,
    targetId: comments.targetId,
    content: comments.content,
    positionMs: comments.positionMs,
    updatedAt: comments.updatedAt,
    audioTrackId: trackAudios.trackId,
    audioVersion: trackAudios.version,
    projectTitle: projects.name,
    projectImage: artworkJsonFromPath(projectImagePathSql(projects.image)),
    simContent: columnSimilaritySql(comments.content, q),
    trackArchivedAt: tracks.archivedAt,
    collectionArchivedAt: collections.archivedAt,
    sessionArchived,
  };
  for (const m of parents) {
    selection[titleKey(m.kind)] = m.nameColumn;
    selection[imageKey(m.kind)] = artworkJsonFromPath(m.commentSearchImagePath);
  }

  return withSearchThreshold(async (tx) => {
    let query = tx
      .select(selection)
      .from(comments)
      .leftJoin(
        projects,
        and(
          eq(comments.targetType, "project"),
          eq(projects.id, comments.targetId)
        )
      )
      .$dynamic();

    for (const m of parents) {
      query = query.leftJoin(
        m.table,
        and(eq(comments.targetType, m.kind), eq(m.table.id, comments.targetId))
      );
    }

    const rows = (await query
      .leftJoin(
        trackAudios,
        and(
          eq(comments.targetType, "track_audio"),
          eq(trackAudios.id, comments.targetId)
        )
      )
      .where(
        and(
          eq(comments.projectId, projectId),
          inArray(comments.targetType, [
            "project" as const,
            ...parents.map((m) => m.kind),
            "track_audio" as const,
          ]),
          columnMatchesQuery(comments.content, q, "body")
        )
      )
      .orderBy(
        desc(columnSimilaritySql(comments.content, q)),
        desc(comments.updatedAt)
      )
      .limit(limit * SQL_LIMIT_HEADROOM)) as CommentSearchRow[];

    const audioTrackIds = [
      ...new Set(
        rows
          .filter(
            (r) => r.targetType === "track_audio" && r.audioTrackId != null
          )
          .map((r) => r.audioTrackId as number)
      ),
    ];
    const audioTracks = audioTrackIds.length
      ? await tx
          .select({
            id: tracks.id,
            title: tracks.title,
            archivedAt: tracks.archivedAt,
            image: artworkJsonFromPath(
              trackImagePathSql(tracks.image, tracks.id, tracks.projectId)
            ),
          })
          .from(tracks)
          .where(inArray(tracks.id, audioTrackIds))
      : [];
    const audioTrackById = new Map(audioTracks.map((t) => [t.id, t]));

    return rows
      .map((row): SearchResult | null => {
        let parentType: "project" | "collection" | "track" | "session";
        let parentId: number;
        let parentTitle: string;
        let image: SearchResult["image"];
        let archived: boolean;

        if (row.targetType === "track_audio") {
          const parent =
            row.audioTrackId == null
              ? undefined
              : audioTrackById.get(row.audioTrackId);
          if (parent == null) return null;
          parentType = "track";
          parentId = parent.id;
          parentTitle = parent.title;
          image = parent.image;
          archived = parent.archivedAt != null;
        } else if (row.targetType === "project") {
          if (row.projectTitle == null) return null;
          parentType = "project";
          parentId = row.targetId;
          parentTitle = row.projectTitle;
          image = row.projectImage ?? null;
          archived = false;
        } else {
          const parent = parents.find((m) => m.kind === row.targetType);
          const name = parent && row[titleKey(parent.kind)];
          if (parent == null || name == null) return null;
          parentType = parent.kind as "collection" | "track" | "session";
          parentId = row.targetId;
          parentTitle = String(name);
          image = (row[imageKey(parent.kind)] ?? null) as SearchResult["image"];
          archived =
            row.targetType === "track"
              ? row.trackArchivedAt != null
              : row.targetType === "collection"
                ? row.collectionArchivedAt != null
                : row.targetType === "session" && row.sessionArchived;
        }

        const score =
          row.simContent * BODY_WEIGHT +
          textMatchBoost(row.content, q) * 0.25 +
          recencyBonus(row.updatedAt);

        const timecode =
          row.positionMs != null ? formatTimecode(row.positionMs) : null;
        const versionTag =
          row.audioVersion != null ? `v${row.audioVersion}` : null;
        const subtitle = timecode
          ? versionTag
            ? `${timecode} · ${versionTag}`
            : timecode
          : parentTitle;

        return {
          type: "comment" as const,
          id: row.id,
          title: parentTitle,
          subtitle,
          projectId,
          matchedField: "comment",
          snippet: extractSnippet(row.content, q),
          isComment: true,
          parentType,
          parentId,
          parentTitle,
          positionMs: row.positionMs,
          audioVersion: row.audioVersion,
          image,
          archived,
          score,
        } satisfies SearchResult;
      })
      .filter((row): row is SearchResult => row !== null)
      .sort(liveThenScore)
      .slice(0, limit);
  }, existingTx);
}

const SEARCHERS: Record<
  SearchType,
  (
    projectId: number,
    q: string,
    limit?: number,
    tx?: Tx
  ) => Promise<SearchResult[]>
> = {
  collection: searchCollections,
  track: searchTracks,
  session: searchSessions,
  repo: searchRepos,
  commit: searchCommits,
  plugin: searchPlugins,
  sample: searchSamples,
  comment: searchComments,
  asset: searchAssets,
};

/**
 * Runs the requested per-type searches across a bounded worker pool (each
 * worker opens one `withSearchThreshold` transaction so `pg_trgm` thresholds
 * stay transaction-local while capping pool usage), preserves exact
 * `uniqueTypes` ordering and fair per-group slots when multiple types are
 * requested, and returns results ordered live-first, then by group priority
 * (`collection > track > session > repo > commit > plugin > sample > comment >
 * asset`), then score. Rows holding the query's words are looked for first; only
 * when no type has one does it run again matching by trigram, for typos.
 */
export async function searchProject(
  projectId: number,
  q: string,
  types: SearchType[],
  limit: number,
  concurrency: number = SEARCH_WORKER_CONCURRENCY
): Promise<SearchResult[]> {
  const trimmed = q.trim();
  if (trimmed.length < MIN_QUERY_LENGTH || types.length === 0) return [];

  const uniqueTypes = [...new Set(types)].sort(
    (a, b) => SEARCH_TYPE_PRIORITY[a] - SEARCH_TYPE_PRIORITY[b]
  );
  const perTypeLimit =
    uniqueTypes.length === 1
      ? Math.min(limit, MAX_SEARCH_LIMIT)
      : Math.min(PER_TYPE_LIMIT, limit);

  const boundedConcurrency = Number.isFinite(concurrency)
    ? Math.max(1, Math.min(Math.floor(concurrency), SEARCH_WORKER_CONCURRENCY))
    : SEARCH_WORKER_CONCURRENCY;
  const workerCount = Math.min(boundedConcurrency, uniqueTypes.length);
  const grouped: SearchResult[][] = Array.from(
    { length: uniqueTypes.length },
    () => []
  );
  let nextIndex = 0;
  let aborted = false;

  const search = (fuzzy: boolean) => {
    nextIndex = 0;
    return Promise.all(
      Array.from({ length: workerCount }, () =>
        withSearchThreshold(
          async (tx) => {
            while (!aborted && nextIndex < uniqueTypes.length) {
              const idx = nextIndex++;
              const type = uniqueTypes[idx]!;
              try {
                grouped[idx] = await SEARCHERS[type](
                  projectId,
                  trimmed,
                  perTypeLimit,
                  tx
                );
              } catch (err) {
                aborted = true;
                throw err;
              }
            }
          },
          undefined,
          fuzzy
        )
      )
    );
  };

  // A spelling guess is only worth showing when nothing holds the words.
  await search(false);
  if (trimmed.length >= 3 && grouped.every((rows) => rows.length === 0)) {
    await search(true);
  }

  const flat = grouped.flat();
  if (flat.length <= limit) {
    return flat.sort(liveThenGroupThenScore);
  }

  const nonEmpty = grouped.filter((rows) => rows.length > 0);
  const floorQuota = Math.max(2, Math.floor(limit / nonEmpty.length));
  const selected: SearchResult[] = [];
  const overflow: SearchResult[] = [];

  for (const rows of nonEmpty) {
    selected.push(...rows.slice(0, floorQuota));
    overflow.push(...rows.slice(floorQuota));
  }

  if (selected.length < limit) {
    overflow.sort(liveThenGroupThenScore);
    selected.push(...overflow.slice(0, limit - selected.length));
  }

  return selected.sort(liveThenGroupThenScore).slice(0, limit);
}

/** Whether a row, or the joined project it is in, is archived. */
const archivedWithProject = (archivedAt: PgColumn) =>
  sql<boolean>`(${archivedAt} is not null or ${projects.archivedAt} is not null)`;

/** The most titles {@link searchTitlesElsewhere} answers, of each kind. */
const ELSEWHERE_LIMIT = 5;

/**
 * Collections and tracks whose title holds `q`, in every project the user
 * belongs to but `exceptProjectId`: what a search of one project should say it
 * did not look at. `subtitle` is the project's name. Titles only, and never by
 * trigram, so a hit is always one the caller can see the reason for. What is
 * archived, or in an archived project, comes last and says so.
 */
export async function searchTitlesElsewhere(
  userId: string,
  q: string,
  exceptProjectId: number | undefined
): Promise<SearchResult[]> {
  const within = (projectColumn: PgColumn) =>
    and(
      eq(members.userId, userId),
      exceptProjectId === undefined
        ? undefined
        : ne(projectColumn, exceptProjectId)
    );

  const [collectionRows, trackRows] = await Promise.all([
    db
      .select({
        id: collections.id,
        title: collections.title,
        projectId: collections.projectId,
        projectName: projects.name,
        updatedAt: collections.updatedAt,
        archived: archivedWithProject(collections.archivedAt),
        image: artworkJsonFromPath(
          collectionImagePathSql(collections.image, collections.projectId)
        ),
      })
      .from(collections)
      .innerJoin(projects, eq(projects.id, collections.projectId))
      .innerJoin(members, eq(members.projectId, collections.projectId))
      .where(
        and(
          within(collections.projectId),
          columnsFilterQuery([collections.title], q)
        )
      )
      .orderBy(
        archivedWithProject(collections.archivedAt),
        desc(columnSimilaritySql(collections.title, q)),
        desc(collections.updatedAt)
      )
      .limit(ELSEWHERE_LIMIT),
    db
      .select({
        id: tracks.id,
        title: tracks.title,
        projectId: tracks.projectId,
        projectName: projects.name,
        updatedAt: tracks.updatedAt,
        archived: archivedWithProject(tracks.archivedAt),
        image: artworkJsonFromPath(
          trackImagePathSql(tracks.image, tracks.id, tracks.projectId)
        ),
      })
      .from(tracks)
      .innerJoin(projects, eq(projects.id, tracks.projectId))
      .innerJoin(members, eq(members.projectId, tracks.projectId))
      .where(
        and(within(tracks.projectId), columnsFilterQuery([tracks.title], q))
      )
      .orderBy(
        archivedWithProject(tracks.archivedAt),
        desc(columnSimilaritySql(tracks.title, q)),
        desc(tracks.updatedAt)
      )
      .limit(ELSEWHERE_LIMIT),
  ]);

  const hit = (
    type: "collection" | "track",
    row: (typeof collectionRows)[number]
  ): SearchResult => ({
    type,
    id: row.id,
    title: row.title,
    subtitle: row.projectName,
    projectId: row.projectId,
    matchedField: "title",
    image: row.image,
    archived: row.archived,
    score: textMatchBoost(row.title, q) + recencyBonus(row.updatedAt),
  });

  return [
    ...collectionRows.map((row) => hit("collection", row)),
    ...trackRows.map((row) => hit("track", row)),
  ].sort(liveThenScore);
}
