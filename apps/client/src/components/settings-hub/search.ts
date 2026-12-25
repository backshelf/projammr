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

/** A setting as a search reads it: its key, and where the hub lists it. */
export type SearchableSetting = {
  key: SettingKey;
  group?: string;
  /** In a group most people never touch, which ranks below every other. */
  advanced?: boolean;
};

/**
 * Scores and ranks settings by relevance:
 * `label (1.0) > keywords (0.8) > group (0.65) > description (0.35)`, the
 * advanced ones after all the others.
 *
 * Short queries (`< 4` chars) require word-prefix hits inside descriptions so
 * random substrings buried in help text don't pollute command palette results.
 * Ties preserve the input array order.
 */
export function scoreSettings<E extends SearchableSetting>(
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

  const last = ({ item }: { item: ScoredSetting<E> }) =>
    Number(item.entry.advanced ?? false);
  scored.sort(
    (a, b) =>
      last(a) - last(b) || b.item.score - a.item.score || a.index - b.index
  );
  return scored.map(({ item }) => item);
}

/**
 * The entries whose setting matches `query`, ranked by match quality across
 * label, keywords, group, and description. A blank query matches nothing.
 */
export function searchSettings<E extends SearchableSetting>(
  entries: readonly E[],
  query: string
): E[] {
  return scoreSettings(entries, query).map(({ entry }) => entry);
}

/**
 * The hub pages, and the parts of them, whose label or keywords match
 * `query`, best first. A page and its parts can all match one word, so a part
 * shows only where it matches better than the page it is in.
 */
export function searchPages<
  P extends {
    label: string;
    keywords: readonly string[];
    section: string;
    page?: string;
  },
>(pages: readonly P[], query: string): P[] {
  const trimmed = query.trim();
  if (trimmed === "") return [];
  const scored = pages.map((page) => ({
    page,
    score: scoreMultiField(
      [
        { text: page.label, weight: 1, strong: true },
        ...(trimmed.length === 1
          ? []
          : page.keywords.map((text) => ({ text, weight: 0.8, strong: true }))),
      ],
      trimmed
    ).score,
  }));
  const wholeScore = new Map(
    scored
      .filter(({ page }) => page.page === undefined)
      .map(({ page, score }) => [`${page.section}/${page.label}`, score])
  );
  return scored
    .filter(
      ({ page, score }) =>
        score > 0 &&
        (page.page === undefined ||
          score > (wholeScore.get(`${page.section}/${page.page}`) ?? 0))
    )
    .sort((a, b) => b.score - a.score)
    .map(({ page }) => page);
}
