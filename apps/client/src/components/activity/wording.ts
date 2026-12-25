import { describeValue } from "@/fields";
import {
  customFieldIdOf,
  isCustomFieldKey,
  kindForField,
} from "@/fields/custom-field";
import type { CustomField, FeedChange } from "@workspace/api/api";
import { pluralizeCount } from "@workspace/session-diff/format";
import type { Formatters } from "@workspace/ui/lib/formatters";

type Named = { id: number; name: string };

/** The project's own words, which name the ids a change records. */
export type ActivityVocabularies = {
  statuses?: Named[];
  priorityLevels?: Named[];
  /** The project's custom fields, which name a `cf_<id>` change and type its values. */
  customFields?: CustomField[];
};

export type WordingContext = {
  vocabularies: ActivityVocabularies;
  /** The feed's `names`: what the other ids in a change are called. */
  names: Readonly<Record<string, string>>;
  format: Formatters;
};

/**
 * One thing somebody did, worded twice: around the name of what they did it to
 * ("linked" … "to Harbour Lights"), for when it is all they did, and on a line of
 * its own ("Linked to Harbour Lights") under a sentence that has named it.
 */
export type Clause = {
  before: string;
  after?: string;
  line: string;
  /** What a count stands for, too many to print, kept behind a disclosure. */
  counted?: { noun: string; names: string[] };
};

type Change = { from: unknown; to: unknown };
type Changes = Record<string, Change>;
type Wording = (
  change: Change,
  context: WordingContext,
  changes: Changes
) => Clause[];

const isBlank = (value: unknown) =>
  value === null || value === undefined || value === "";
const quoted = (text: unknown) => `“${String(text)}”`;
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const clause = (before: string, after: string, line: string): Clause[] => [
  { before, after, line },
];

/** "set the tempo of … to 124 BPM", or "cleared the tempo of …". */
const sets =
  (
    label: string,
    show: (value: unknown, context: WordingContext) => string | undefined = (
      value
    ) => String(value)
  ): Wording =>
  ({ to }, context) => {
    if (isBlank(to)) {
      return clause(`cleared the ${label} of`, "", `Cleared the ${label}`);
    }
    const value = show(to, context);
    // The value has a name nobody can give any more, so only that it moved is said.
    return value === undefined
      ? clause(`changed the ${label} of`, "", `Changed the ${label}`)
      : clause(
          `set the ${label} of`,
          `to ${value}`,
          `Set the ${label} to ${value}`
        );
  };

const nameIn = (vocabulary: Named[] | undefined, id: unknown) =>
  vocabulary?.find((entry) => entry.id === id)?.name;

const renames: Wording = ({ from, to }) => {
  const moved = `from ${quoted(from)} to ${quoted(to)}`;
  return clause("renamed", moved, `Renamed ${moved}`);
};

const edits =
  (what: string): Wording =>
  () =>
    clause(`edited the ${what} of`, "", `Edited the ${what}`);

/** A title list may hold a title twice, so entries are counted, not looked up. */
function missingFrom(list: string[], other: string[]): string[] {
  const left = [...other];
  return list.filter((title) => {
    const at = left.indexOf(title);
    if (at === -1) return true;
    left.splice(at, 1);
    return false;
  });
}

const titleList = (value: unknown): string[] =>
  Array.isArray(value) ? value.map(String) : [];

/** What a list gained and lost: named when it is one thing, else counted. */
function listClauses(change: Change, noun: string): Clause[] {
  const from = titleList(change.from);
  const to = titleList(change.to);
  const part = (verb: string, link: string, titles: string[]): Clause[] => {
    if (titles.length === 0) return [];
    const [only] = titles;
    const what =
      titles.length === 1 && only
        ? `the ${noun} ${quoted(only)}`
        : pluralizeCount(titles.length, noun);
    return [
      {
        before: `${verb} ${what} ${link}`,
        line: `${capital(verb)} ${what}`,
        counted: titles.length > 1 ? { noun, names: titles } : undefined,
      },
    ];
  };
  return [
    ...part("added", "to", missingFrom(to, from)),
    ...part("removed", "from", missingFrom(from, to)),
  ];
}

/** A tracklist: what joined and left it, or that its order moved. */
const tracklist: Wording = (change) => {
  const moved = listClauses(change, "track");
  if (moved.length > 0) return moved;
  return [
    {
      before: "reordered the tracks of",
      line: "Reordered the tracks",
      counted: { noun: "track", names: titleList(change.to) },
    },
  ];
};

/** One of the words a project keeps, recorded as its text rather than an id. */
const vocabularyWord =
  (noun: string): Wording =>
  ({ from, to }) => {
    if (isBlank(from) && isBlank(to)) return [];
    if (isBlank(from)) {
      const what = `added the ${noun} ${quoted(to)}`;
      return clause(`${what} to`, "", capital(what));
    }
    if (isBlank(to)) {
      const what = `removed the ${noun} ${quoted(from)}`;
      return clause(`${what} from`, "", capital(what));
    }
    const what = `changed the ${noun} ${quoted(from)} to ${quoted(to)}`;
    return clause(`${what} in`, "", capital(what));
  };

/** Something about one of those words that its own text does not say. */
const vocabularyDetail =
  (word: string, what: string): Wording =>
  (_change, _context, changes) =>
    // Beside a word that was added or renamed, that is the news.
    word in changes ? [] : clause(`changed ${what} in`, "", `Changed ${what}`);

/**
 * How each field a change may name is said. This is the whole list: a field that
 * is not here (what a scan read from a file, a column added since) is left out
 * rather than printed as the database spells it.
 */
const WORDING: Record<string, Wording> = {
  title: renames,
  name: renames,
  notes: edits("notes"),
  description: edits("description"),
  links: edits("links"),
  artists: sets("artists", (value) => titleList(value).join(", ")),
  isrc: sets("ISRC"),
  iswc: sets("ISWC"),
  upc: sets("UPC"),
  releaseDate: sets("release date", (value, { format }) =>
    format.date(String(value))
  ),
  timeSignature: sets("time signature"),
  tempo: sets("tempo", (value, { format }) =>
    format.tempo(String(value), { unit: true })
  ),
  explicit: ({ to }) =>
    to
      ? clause("marked", "as explicit", "Marked as explicit")
      : clause("marked", "as not explicit", "Marked as not explicit"),
  // The two halves of a key are two columns; both moving is one change.
  rootNote: (change, context, { scale }) => {
    if (!scale) return sets("root note")(change, context, {});
    const key = isBlank(change.to)
      ? null
      : context.format.key(
          String(change.to),
          isBlank(scale.to) ? null : String(scale.to)
        );
    return key === null
      ? clause("cleared the key of", "", "Cleared the key")
      : clause("set the key of", `to ${key}`, `Set the key to ${key}`);
  },
  scale: (change, context, { rootNote }) =>
    rootNote ? [] : sets("scale")(change, context, {}),
  image: ({ from, to }) =>
    isBlank(to)
      ? clause("removed the cover from", "", "Removed the cover")
      : isBlank(from)
        ? clause("added a cover to", "", "Added a cover")
        : clause("changed the cover of", "", "Changed the cover"),
  statusId: (change, context) => {
    const { statuses } = context.vocabularies;
    const before = nameIn(statuses, change.from);
    const after = nameIn(statuses, change.to);
    if (after === undefined) {
      return sets("status", () => undefined)(change, context, {});
    }
    const moved =
      before === undefined ? `to ${after}` : `from ${before} to ${after}`;
    return clause("moved", moved, `Moved ${moved}`);
  },
  priorityId: sets("priority", (value, { vocabularies }) =>
    nameIn(vocabularies.priorityLevels, value)
  ),
  trackId: ({ from, to }, { names }) => {
    const track = (id: unknown) =>
      names[`track:${String(id)}`] ?? "a track since deleted";
    if (isBlank(to)) {
      if (isBlank(from)) return [];
      return clause(
        "unlinked",
        `from ${track(from)}`,
        `Unlinked from ${track(from)}`
      );
    }
    return clause("linked", `to ${track(to)}`, `Linked to ${track(to)}`);
  },
  main: ({ to }) =>
    to
      ? clause("made", "the main set", "Made the main set")
      : clause(
          "stopped using",
          "as the main set",
          "Stopped being the main set"
        ),
  inboxDismissedAt: ({ to }) =>
    isBlank(to)
      ? clause(
          "put",
          "back with the unassigned sets",
          "Put back with the unassigned sets"
        )
      : clause(
          "dismissed",
          "from the unassigned sets",
          "Dismissed from the unassigned sets"
        ),
  archivedAt: ({ to }) =>
    isBlank(to)
      ? clause("unarchived", "", "Unarchived")
      : clause("archived", "", "Archived"),
  projectId: ({ from, to }, { names }) => {
    const project = (id: unknown) =>
      names[`project:${String(id)}`] ?? "another project";
    const moved = `from ${project(from)} to ${project(to)}`;
    return clause("moved", moved, `Moved ${moved}`);
  },
  owner: ({ to }, { names }) => {
    const owner = names[`user:${String(to)}`] ?? "someone else";
    return clause("handed", `over to ${owner}`, `Handed over to ${owner}`);
  },
  versions: (change) => listClauses(change, "version"),
  // A move is recorded on both tracks, each naming the other.
  versionMovedTo: ({ from, to }) =>
    clause(
      `moved the version ${quoted(from)} from`,
      `to ${quoted(to)}`,
      `Moved the version ${quoted(from)} to ${quoted(to)}`
    ),
  versionMovedFrom: ({ from, to }) =>
    clause(
      `moved the version ${quoted(to)} to`,
      `from ${quoted(from)}`,
      `Moved the version ${quoted(to)} here from ${quoted(from)}`
    ),
  labels: (change) => listClauses(change, "label"),
  relations: (change) => listClauses(change, "relation"),
  tracks: tracklist,
  // Adding to a tracklist records both; what was added says it all.
  trackOrder: (change, context, changes) =>
    "tracks" in changes ? [] : tracklist(change, context, changes),
  lyrics: ({ to }) =>
    to === "edited"
      ? clause("edited the lyrics of", "", "Edited the lyrics")
      : isBlank(to)
        ? clause("unlinked the lyrics of", "", "Unlinked the lyrics")
        : clause("linked lyrics to", "", "Linked lyrics"),
  status: vocabularyWord("status"),
  label: vocabularyWord("label"),
  colourHex: vocabularyDetail("label", "a label’s colour"),
  priority: vocabularyWord("priority level"),
  colour: vocabularyDetail("priority", "a priority level’s colour"),
  isDefault: vocabularyDetail("priority", "the default priority level"),
  relationType: vocabularyWord("relation type"),
};

function customFieldClauses(
  field: CustomField | undefined,
  { to }: Change,
  format: Formatters
): Clause[] {
  // A field deleted since has taken its name and its options with it.
  if (!field) return [];
  if (isBlank(to)) {
    return clause(`cleared ${field.name} on`, "", `Cleared ${field.name}`);
  }
  if (
    typeof to !== "string" &&
    typeof to !== "number" &&
    typeof to !== "boolean"
  ) {
    return clause(`changed ${field.name} on`, "", `Changed ${field.name}`);
  }
  const value = describeValue(kindForField(field), to, format);
  return clause(
    `set ${field.name} on`,
    `to ${value}`,
    `Set ${field.name} to ${value}`
  );
}

/** Everything one change did that there are words for, in the order recorded. */
export function clausesOf(
  changes: FeedChange["changes"],
  context: WordingContext
): Clause[] {
  if (!changes) return [];
  const all = changes as Changes;
  return Object.entries(all).flatMap(([field, change]) => {
    if (isCustomFieldKey(field)) {
      const id = customFieldIdOf(field);
      return customFieldClauses(
        context.vocabularies.customFields?.find((f) => f.id === id),
        change,
        context.format
      );
    }
    return Object.hasOwn(WORDING, field)
      ? WORDING[field]!(change, context, all)
      : [];
  });
}
