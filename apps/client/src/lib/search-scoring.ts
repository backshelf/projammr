/**
 * Shared client-side search tokenization and multi-field relevance scoring.
 * Used across CommandPalette's 0ms local index, Settings Hub search, and
 * EntityPicker so every in-memory search ranks exact > prefix > word-start >
 * substring > initials consistently.
 */

const MAX_TOKENS = 8;

export function tokenizeSearch(query: string): string[] {
  return query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, MAX_TOKENS);
}

function isBoundary(ch: string | undefined): boolean {
  return ch === undefined || /[\s\-_/.,()[\]:;'"#]/.test(ch);
}

/** True when `token` starts at index 0 or right after whitespace/punctuation. */
function hasWordPrefix(haystackLower: string, token: string): boolean {
  let idx = haystackLower.indexOf(token);
  while (idx !== -1) {
    if (idx === 0 || isBoundary(haystackLower[idx - 1])) return true;
    idx = haystackLower.indexOf(token, idx + 1);
  }
  return false;
}

/** Whether `query` starts `text` or one of its words, ignoring case. */
export const startsWord = (text: string, query: string): boolean =>
  hasWordPrefix(text.toLowerCase(), query.trim().toLowerCase());

/**
 * Matches word initials in order (e.g. "lt" -> "Low Tide", "bs" -> "Bass Synth").
 * Only activates for single-token queries of 2+ chars to avoid false positives.
 */
function matchesWordInitials(
  haystackLower: string,
  queryLower: string
): boolean {
  if (queryLower.length < 2 || /\s/.test(queryLower)) return false;
  const words = haystackLower.split(/[\s\-_/.,()[\]:;'"]+/).filter(Boolean);
  if (words.length < queryLower.length) return false;

  let wi = 0;
  for (let qi = 0; qi < queryLower.length; qi++) {
    const ch = queryLower[qi]!;
    while (wi < words.length && words[wi]![0] !== ch) wi++;
    if (wi >= words.length) return false;
    wi++;
  }
  return true;
}

export type ScoreFieldOptions = {
  /** Require word-prefix match for 1-char queries (default true). */
  singleCharPrefixOnly?: boolean;
  /**
   * When true, short queries (< 4 chars) must match on a word start rather than
   * mid-word — keeps verbose descriptions from lighting up on random bigrams.
   */
  wordPrefixForShort?: boolean;
};

/**
 * Scores a single text field against a normalized query (`0` = no match, up to `100`).
 */
export function scoreTextField(
  value: string | null | undefined,
  queryLower: string,
  tokens: readonly string[],
  options: ScoreFieldOptions = {}
): number {
  if (!value || !queryLower || tokens.length === 0) return 0;
  const lower = value.trim().toLowerCase();
  if (!lower) return 0;

  const { singleCharPrefixOnly = true, wordPrefixForShort = false } = options;

  if (queryLower.length === 1 && singleCharPrefixOnly) {
    if (lower === queryLower) return 100;
    if (lower.startsWith(queryLower)) return 80;
    if (hasWordPrefix(lower, queryLower)) return 60;
    return 0;
  }

  if (lower === queryLower) return 100;
  if (lower.startsWith(queryLower)) return 85;
  if (hasWordPrefix(lower, queryLower)) return 75;
  if (tokens.every((token) => hasWordPrefix(lower, token))) return 65;

  if (wordPrefixForShort && queryLower.length < 4) {
    return 0;
  }

  if (lower.includes(queryLower)) return 50;
  if (tokens.every((token) => lower.includes(token))) return 40;
  if (tokens.length === 1 && matchesWordInitials(lower, queryLower)) return 35;

  return 0;
}

export type WeightedSearchField = {
  text: string | null | undefined;
  weight: number;
  /** Marks primary/tag fields vs secondary prose descriptions. */
  strong?: boolean;
  options?: ScoreFieldOptions;
};

export type MultiFieldScore = {
  score: number;
  /** True when at least one `strong` field contributed to the match. */
  strong: boolean;
};

/**
 * Scores an entity across multiple weighted fields, supporting both single-field
 * full matches and cross-field multi-token matches (e.g. artist + song word).
 */
export function scoreMultiField(
  fields: readonly WeightedSearchField[],
  query: string
): MultiFieldScore {
  const queryLower = query.trim().toLowerCase();
  const tokens = tokenizeSearch(queryLower);
  if (!queryLower || tokens.length === 0) return { score: 0, strong: false };

  let bestScore = 0;
  let bestStrong = false;

  for (const field of fields) {
    if (!field.text) continue;
    const raw = scoreTextField(field.text, queryLower, tokens, field.options);
    if (raw > 0) {
      const weighted = raw * field.weight;
      if (weighted > bestScore) {
        bestScore = weighted;
        bestStrong = Boolean(field.strong);
      } else if (weighted === bestScore && field.strong) {
        bestStrong = true;
      }
    }
  }

  if (bestScore > 0) {
    return { score: bestScore, strong: bestStrong };
  }

  // Multi-word cross-field match: every token must hit at least one field.
  if (tokens.length > 1) {
    let sum = 0;
    let anyStrong = false;
    for (const token of tokens) {
      let tokenBest = 0;
      let tokenStrong = false;
      for (const field of fields) {
        if (!field.text) continue;
        const raw = scoreTextField(field.text, token, [token], field.options);
        if (raw > 0) {
          const weighted = raw * field.weight;
          if (weighted > tokenBest) {
            tokenBest = weighted;
            tokenStrong = Boolean(field.strong);
          }
        }
      }
      if (tokenBest === 0) return { score: 0, strong: false };
      sum += tokenBest;
      if (tokenStrong) anyStrong = true;
    }
    return { score: (sum / tokens.length) * 0.85, strong: anyStrong };
  }

  return { score: 0, strong: false };
}
