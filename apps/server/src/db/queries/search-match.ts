import { and, or, type SQL, sql } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import { tracks } from "../schema/tracks.js";
import { escapeLikeTerm } from "./pagination.js";

const MAX_QUERY_TOKENS = 8;

/**
 * Exact SQL expression backing the `tracks_artists_trgm` GIN index on `tracks`.
 * Sharing this expression lets Postgres use that index for both global search
 * and table `?q=` filtering.
 */
export const tracksArtistsTextSql = sql<string>`regexp_replace(jsonb_path_query_array(${tracks.artists},'strict $[*]')::text, '^\\[|\\]$|"', '', 'g')`;

/** Splits a user query into bounded, non-empty whitespace tokens. */
function tokenizeQuery(q: string): string[] {
  return q.trim().split(/\s+/).filter(Boolean).slice(0, MAX_QUERY_TOKENS);
}

/**
 * Hybrid trigram + escaped `ILIKE` predicate for a text column.
 *
 * - 1-char queries match word prefixes on primary fields only, preventing
 *   single-letter noise across long prose columns.
 * - 2-char queries match substrings on primary/identifier fields and word
 *   prefixes on body fields.
 * - 3+ char queries combine tokenized `ILIKE` (catching short words inside long
 *   titles and out-of-order multi-word queries) with `pg_trgm` `%` and `<%`
 *   (`word_similarity`), both of which use `gin_trgm_ops` indexes and catch typos.
 * - Body fields never match by trigram: any few letters resemble something in a
 *   long enough text ("canopy" and "can we").
 */
export function columnMatchesQuery(
  col: SQL | PgColumn,
  q: string,
  mode: "primary" | "body" = "primary"
): SQL {
  const trimmed = q.trim();
  if (trimmed.length === 0) return sql`false`;

  const escaped = escapeLikeTerm(trimmed);
  if (trimmed.length === 1) {
    if (mode === "body") return sql`false`;
    return sql`(${col} ilike ${`${escaped}%`} or ${col} ilike ${`% ${escaped}%`})`;
  }

  if (trimmed.length === 2) {
    if (mode === "body") {
      return sql`(${col} ilike ${`${escaped}%`} or ${col} ilike ${`% ${escaped}%`})`;
    }
    return sql`${col} ilike ${`%${escaped}%`}`;
  }

  const tokens = tokenizeQuery(trimmed);
  const tokenClauses = tokens.map(
    (token) => sql`${col} ilike ${`%${escapeLikeTerm(token)}%`}`
  );
  const allTokens =
    tokenClauses.length === 1 ? tokenClauses[0]! : and(...tokenClauses)!;

  if (mode === "body") return sql`(${allTokens})`;
  return sql`((${allTokens}) or ${col} % ${trimmed} or ${trimmed} <% ${col})`;
}

/** The tempo a query names ("124", "124 bpm"), or null. */
export function queryTempo(q: string): number | null {
  const digits = /^(\d{2,3})(?:\s*bpm)?$/i.exec(q.trim())?.[1];
  return digits ? Number(digits) : null;
}

/** The start of a key a query names ("a min", "F# Minor"), or null. A bare note
 *  letter is the start of a word far more often than it is a key. */
export function queryKeyPrefix(q: string): string | null {
  const [, note, scale] =
    /^([a-g][#b♯♭]?)\s+(m\S*(?:\s+\S+)*)$/i.exec(q.trim()) ?? [];
  if (!note || !scale) return null;
  return `${note.replace("♯", "#").replace("♭", "b")} ${scale}`;
}

/**
 * Deterministic multi-column substring filter for table `?q=` and bulk
 * `all: true` selection queries. Every whitespace token must match at least one
 * column via escaped `ILIKE` (never fuzzy trigram matching), preventing bulk
 * writes from over-selecting similarly spelled rows while still letting
 * Postgres `gin_trgm_ops` indexes accelerate 3+ character tokens.
 */
export function columnsFilterQuery(
  cols: readonly (SQL | PgColumn)[],
  q: string | undefined
): SQL | undefined {
  const trimmed = q?.trim();
  if (!trimmed || cols.length === 0) return undefined;
  const tokens = tokenizeQuery(trimmed);
  if (tokens.length === 0) return undefined;

  const perToken = tokens.map((token) => {
    const pattern = `%${escapeLikeTerm(token)}%`;
    const perCol = cols.map((col) => sql`${col} ilike ${pattern}`);
    return perCol.length === 1 ? perCol[0]! : or(...perCol)!;
  });
  return perToken.length === 1 ? perToken[0]! : and(...perToken)!;
}

/**
 * Weighted similarity score for SQL ordering (`0..1`), combining whole-string
 * `similarity` and `word_similarity` (so a short query matching one word of a
 * longer title still ranks cleanly ahead of distant trigram noise).
 */
export function columnSimilaritySql(
  col: SQL | PgColumn,
  q: string
): SQL<number> {
  const trimmed = q.trim();
  if (trimmed.length === 0) return sql<number>`0`;
  if (trimmed.length < 3) {
    const escaped = escapeLikeTerm(trimmed);
    return sql<number>`case
      when ${col} ilike ${escaped} then 1.0
      when ${col} ilike ${`${escaped}%`} then 0.85
      when ${col} ilike ${`% ${escaped}%`} then 0.65
      when ${col} ilike ${`%${escaped}%`} then 0.4
      else 0.0
    end`;
  }
  return sql<number>`greatest(
    coalesce(similarity(${col}, ${trimmed}), 0),
    coalesce(word_similarity(${trimmed}, ${col}), 0) * 0.85
  )`;
}

function isWordBoundaryChar(ch: string | undefined): boolean {
  return ch === undefined || /[\s\-_/.,()[\]:;'"]/.test(ch);
}

function hasWordPrefix(haystack: string, token: string): boolean {
  let idx = haystack.indexOf(token);
  while (idx !== -1) {
    if (idx === 0 || isWordBoundaryChar(haystack[idx - 1])) return true;
    idx = haystack.indexOf(token, idx + 1);
  }
  return false;
}

/**
 * Deterministic boost layered onto trigram similarity for primary names/titles:
 * exact > prefix > all-token word-start > all-token substring.
 */
export function textMatchBoost(value: string, q: string): number {
  const lowerValue = value.trim().toLowerCase();
  const lowerQ = q.trim().toLowerCase();
  if (!lowerValue || !lowerQ) return 0;

  if (lowerValue === lowerQ) return 2.0;
  if (lowerValue.startsWith(lowerQ)) return 1.0;

  const tokens = tokenizeQuery(lowerQ);
  if (
    tokens.length > 0 &&
    tokens.every((token) => hasWordPrefix(lowerValue, token))
  ) {
    return 0.75;
  }
  if (
    tokens.length > 0 &&
    tokens.every((token) => lowerValue.includes(token))
  ) {
    return 0.45;
  }
  return 0;
}

/** In-memory equivalent of multi-token matching for decrypted note summaries. */
export function textMatchesQuery(text: string, q: string): boolean {
  const lowerText = text.toLowerCase();
  const tokens = tokenizeQuery(q.toLowerCase());
  if (tokens.length === 0) return false;
  if (tokens.length === 1 && tokens[0]!.length < 3) {
    return hasWordPrefix(lowerText, tokens[0]!);
  }
  return tokens.every((token) => lowerText.includes(token));
}

/**
 * The written line that answers `q` in a document whose text matches it: the
 * first holding every word, else the first holding any. Null when the document
 * does not match.
 */
export function matchingLine(
  lines: readonly string[],
  q: string
): string | null {
  if (!textMatchesQuery(lines.join("\n"), q)) return null;
  const tokens = tokenizeQuery(q.toLowerCase());
  return (
    lines.find((line) => textMatchesQuery(line, q)) ??
    lines.find((line) =>
      tokens.some((token) => line.toLowerCase().includes(token))
    ) ??
    null
  );
}

/**
 * Produces a compact single-line excerpt centered around the first matching
 * token so mid-document notes, lyrics, and comments show the matched passage.
 */
export function extractSnippet(
  value: string | null | undefined,
  q: string,
  maxLength = 140
): string | undefined {
  if (!value) return undefined;
  const clean = value.replace(/\s+/g, " ").trim();
  if (!clean) return undefined;
  if (clean.length <= maxLength) return clean;

  const lower = clean.toLowerCase();
  const trimmed = q.trim().toLowerCase();
  let matchAt = trimmed ? lower.indexOf(trimmed) : -1;
  if (matchAt === -1) {
    for (const token of tokenizeQuery(trimmed)) {
      const idx = lower.indexOf(token);
      if (idx !== -1 && (matchAt === -1 || idx < matchAt)) {
        matchAt = idx;
      }
    }
  }

  if (matchAt === -1 || matchAt < Math.floor(maxLength * 0.55)) {
    return `${clean.slice(0, maxLength).trimEnd()}…`;
  }

  let start = Math.max(0, matchAt - 36);
  if (start > 0) {
    const nextSpace = clean.indexOf(" ", start);
    if (nextSpace !== -1 && nextSpace < matchAt) {
      start = nextSpace + 1;
    }
  }
  const end = start + maxLength;
  const body = clean.slice(start, end).trim();
  const prefix = start > 0 ? "…" : "";
  const suffix = end < clean.length ? "…" : "";
  return `${prefix}${body}${suffix}`;
}
