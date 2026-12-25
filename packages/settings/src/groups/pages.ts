import { z } from "zod";
import { defineGroup, defineSetting } from "../define.js";
import { arrangedList, optionsOf } from "../options.js";

/**
 * The project home's sections, top to bottom. `overview` is the description
 * beside the artwork, `add` the line gathering every empty section's add
 * action. `new`, `feedback`, `continue` and `activity` lead: what changed, what
 * waits on someone, and where the viewer was.
 */
export const PROJECT_HOME_SECTIONS = [
  "new",
  "feedback",
  "continue",
  "activity",
  "unassigned-sets",
  "quiet",
  "jobs",
  "overview",
  "collections",
  "tracks",
  "plugins",
  "samples",
  "heatmap",
  "links",
  "attachments",
  "comments",
  "add",
] as const;

export const PROJECT_HOME_HIDDEN_SECTIONS = [
  "plugins",
  "samples",
  "heatmap",
] as const;

/** A collection page's sections, top to bottom. */
export const COLLECTION_PAGE_SECTIONS = [
  "overview",
  "tracks",
  "attachments",
  "comments",
  "add",
  "activity",
] as const;

/** A track page's sections below its audio, top to bottom. */
export const TRACK_PAGE_SECTIONS = [
  "overview",
  "lyrics",
  "relations",
  "attachments",
  "comments",
  "add",
  "activity",
] as const;

/** A session page's sections, top to bottom. */
export const SESSION_PAGE_SECTIONS = [
  "notes",
  "structure",
  "attachments",
  "samples",
  "history",
  "comments",
  "add",
] as const;

/** Every section's name, across the pages that share some. */
const SECTION_LABELS = {
  new: "New",
  feedback: "Open feedback",
  continue: "Continue",
  "unassigned-sets": "Unassigned DAW sets",
  quiet: "Gone quiet",
  jobs: "Jobs",
  overview: "Overview",
  collections: "Collections",
  plugins: "Plugins",
  samples: "Samples",
  heatmap: "Work heatmap",
  links: "Links",
  attachments: "Attachments",
  comments: "Comments",
  add: "Add",
  activity: "Activity",
  tracks: "Tracks",
  lyrics: "Lyrics",
  relations: "Relations",
  notes: "Notes",
  structure: "Structure",
  history: "History",
} as const;

type SectionId = keyof typeof SECTION_LABELS;

/** A page's sections as a list the viewer arranges, labelled. */
function sectionList<const Id extends SectionId>(
  ids: readonly [Id, ...Id[]],
  hiddenByDefault: readonly Id[] = []
) {
  const hidden = new Set<Id>(hiddenByDefault);
  return {
    schema: arrangedList(z.object({ id: z.enum(ids), shown: z.boolean() })),
    default: ids.map((id) => ({ id, shown: !hidden.has(id) })),
    control: {
      kind: "custom",
      component: "ordered-list",
      options: ids.map((id) => ({ value: id, label: SECTION_LABELS[id] })),
    },
  } as const;
}

export const group = defineGroup({
  id: "pages",
  section: "personal",
  label: "Pages",
  description:
    "The sections each page shows, what the plugins and samples pages list first, and what happens after you create something.",
  order: 70,
  advanced: true,
});

export const settings = [
  defineSetting({
    key: "pages.projectHomeSections",
    group: "pages",
    label: "Project home",
    description: "The sections a project's home shows, in what order.",
    keywords: ["project", "home", "sections", "order", "hide"],
    scopes: ["user", "instance"],
    ...sectionList(PROJECT_HOME_SECTIONS, PROJECT_HOME_HIDDEN_SECTIONS),
    audience: "all",
  }),
  defineSetting({
    key: "pages.getStarted",
    group: "pages",
    label: "Get started steps",
    description:
      "A project's home keeps its first steps (audio, dit and inviting people) until each is done. An empty project always shows them.",
    keywords: ["get started", "onboarding", "checklist", "first", "hide"],
    scopes: ["user", "instance"],
    schema: z.boolean(),
    default: true,
    control: { kind: "toggle" },
    audience: "all",
  }),
  defineSetting({
    key: "pages.collectionSections",
    group: "pages",
    label: "Collection page",
    description:
      "The sections a collection's page shows, in what order. Until you arrange them, a phone puts the tracks first.",
    keywords: ["collection", "sections", "order", "hide"],
    scopes: ["user", "instance"],
    ...sectionList(COLLECTION_PAGE_SECTIONS),
    audience: "all",
  }),
  defineSetting({
    key: "pages.trackSections",
    group: "pages",
    label: "Track page",
    description: "The sections under a track's audio, in what order.",
    keywords: ["track", "sections", "order", "hide"],
    scopes: ["user", "instance"],
    ...sectionList(TRACK_PAGE_SECTIONS),
    audience: "all",
  }),
  defineSetting({
    key: "pages.sessionSections",
    group: "pages",
    label: "Session page",
    description: "The sections a session's page shows, in what order.",
    keywords: ["session", "sections", "order", "hide"],
    scopes: ["user", "instance"],
    ...sectionList(SESSION_PAGE_SECTIONS),
    audience: "all",
  }),
  defineSetting({
    key: "pages.pluginsOrigin",
    group: "pages",
    label: "Plugins page lists",
    description: "Which devices the plugins page lists when it opens.",
    keywords: ["plugins", "inventory", "devices", "builtin"],
    scopes: ["user", "instance"],
    schema: z.enum(["all", "builtin", "plugin"]),
    default: "all",
    control: {
      kind: "select",
      options: optionsOf({
        all: "Every device",
        builtin: "Built-in devices",
        plugin: "Third-party plugins",
      }),
    },
    audience: "all",
  }),
  defineSetting({
    key: "pages.pluginsStock",
    group: "pages",
    label: "Show stock devices in plugin chains",
    description:
      "Include Ableton's own devices when the plugins page draws a chain.",
    keywords: ["plugins", "stock", "chain", "inventory"],
    scopes: ["user", "instance"],
    schema: z.boolean(),
    default: false,
    control: { kind: "toggle" },
    audience: "all",
  }),
  defineSetting({
    key: "pages.samplesShow",
    group: "pages",
    label: "Samples page lists",
    description: "Which samples the samples page lists when it opens.",
    keywords: ["samples", "missing", "inventory"],
    scopes: ["user", "instance"],
    schema: z.enum(["all", "missing"]),
    default: "all",
    control: {
      kind: "select",
      options: optionsOf({ all: "Every sample", missing: "Missing ones" }),
    },
    audience: "all",
  }),
  defineSetting({
    key: "pages.samplesLibrary",
    group: "pages",
    label: "List library samples",
    description:
      "Include samples from Ableton's libraries and packs on the samples page.",
    keywords: ["samples", "library", "packs", "inventory"],
    scopes: ["user", "instance"],
    schema: z.boolean(),
    default: false,
    control: { kind: "toggle" },
    audience: "all",
  }),
  defineSetting({
    key: "pages.samplesStock",
    group: "pages",
    label: "Show stock devices in sample chains",
    description:
      "Include Ableton's own devices when the samples page draws a chain.",
    keywords: ["samples", "stock", "chain", "inventory"],
    scopes: ["user", "instance"],
    schema: z.boolean(),
    default: false,
    control: { kind: "toggle" },
    audience: "all",
  }),
  defineSetting({
    key: "pages.afterCreate",
    group: "pages",
    label: "After creating",
    description: "Where you go once something new is made.",
    keywords: ["create", "new", "form", "redirect"],
    scopes: ["user", "instance"],
    schema: z.enum(["open", "stay", "add-another"]),
    default: "open",
    control: {
      kind: "select",
      options: optionsOf({
        open: "Open it",
        stay: "Stay where I was",
        "add-another": "Add another",
      }),
    },
    audience: "all",
  }),
  defineSetting({
    key: "pages.audioCommentPinned",
    group: "pages",
    label: "Pin comments to the playhead",
    description:
      "A new comment on the audio that is playing starts pinned to where it is.",
    keywords: ["comment", "timestamp", "playhead", "pin"],
    scopes: ["user", "instance"],
    schema: z.boolean(),
    default: true,
    control: { kind: "toggle" },
    audience: "all",
  }),
];
