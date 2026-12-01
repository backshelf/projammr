import { scoreMultiField } from "@/lib/search-scoring";
import { SETTINGS, type SettingKey } from "@workspace/settings";

type SettingSearchDoc = {
  label: string;
  keywords: string;
  description: string;
};

/** Each setting's split searchable fields, cached once. */
const docs = new Map<SettingKey, SettingSearchDoc>();

function docOf(key: SettingKey): SettingSearchDoc {
  let doc = docs.get(key);
  if (doc === undefined) {
    const { label, description, keywords } = SETTINGS[key];
    doc = {
      label,
      keywords: keywords.join(" "),
      description,
    };
    docs.set(key, doc);
  }
  return doc;
}

export type ScoredSetting<E> = {
  entry: E;
  score: number;
  /** True when the match came from the setting's label, group, or keywords rather than description prose alone. */
  strong: boolean;
};

/**
 * Scores and ranks settings by relevance:
 * `label (1.0) > keywords (0.8) > group (0.65) > description (0.35)`.
 *
 * Short queries (`< 4` chars) require word-prefix hits inside descriptions so
 * random substrings buried in help text don't pollute command palette results.
 * Ties preserve the input array order.
 */
export function scoreSettings<E extends { key: SettingKey; group?: string }>(
  entries: readonly E[],
  query: string
): ScoredSetting<E>[] {
  const trimmed = query.trim();
  if (trimmed.length === 0) return [];
  const singleChar = trimmed.length === 1;

  const scored: { item: ScoredSetting<E>; index: number }[] = [];
  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index]!;
    const doc = docOf(entry.key);
    const fields = singleChar
      ? [{ text: doc.label, weight: 1.0, strong: true }]
      : [
          { text: doc.label, weight: 1.0, strong: true },
          { text: doc.keywords, weight: 0.8, strong: true },
          { text: entry.group, weight: 0.65, strong: true },
          {
            text: doc.description,
            weight: 0.35,
            strong: false,
            options: { wordPrefixForShort: true },
          },
        ];
    const { score, strong } = scoreMultiField(fields, trimmed);
    if (score > 0) {
      scored.push({ item: { entry, score, strong }, index });
    }
  }

  scored.sort((a, b) => b.item.score - a.item.score || a.index - b.index);
  return scored.map(({ item }) => item);
}

/**
 * The entries whose setting matches `query`, ranked by match quality across
 * label, keywords, group, and description. A blank query matches nothing.
 */
export function searchSettings<E extends { key: SettingKey; group?: string }>(
  entries: readonly E[],
  query: string
): E[] {
  return scoreSettings(entries, query).map(({ entry }) => entry);
}
