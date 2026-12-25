import { z } from "zod";
import { defineGroup, defineSetting } from "../define.js";
import { optionsOf } from "../options.js";

/**
 * The client's table kinds. Declared here rather than imported from
 * `@workspace/api`, since this package has no dependency on it.
 */
export const TABLE_KINDS = ["track", "collection", "session"] as const;
export type TableKind = (typeof TABLE_KINDS)[number];

const TABLE_KIND_LABELS: Readonly<Record<TableKind, string>> = {
  track: "Tracks",
  collection: "Collections",
  session: "Sessions",
};

/** The kinds with a board view (a status to lay out by): tracks and collections. */
const BOARD_KINDS = [
  "track",
  "collection",
] as const satisfies readonly TableKind[];

/**
 * The tables that remember how they were left: each kind's own list, a
 * collection page's track list and the project home's collections.
 */
const TABLE_PLACES = [
  ...TABLE_KINDS,
  "collectionTracks",
  "projectCollections",
] as const;

/** Every scope but the user-only keys below. */
const CASCADE_SCOPES = ["user", "project", "instance"] as const;

export const group = defineGroup({
  id: "tables",
  section: "personal",
  label: "Tables",
  description:
    "The columns, order and view each table opens with, and how its rows behave.",
  order: 75,
  advanced: true,
});

/** One kind's `Columns`, `Sort` and `Grouping` keys. */
function kindSettings(kind: TableKind) {
  const label = TABLE_KIND_LABELS[kind];
  const lower = label.toLowerCase();
  return [
    defineSetting({
      key: `tables.${kind}Columns`,
      group: "tables",
      label: `${label}: columns`,
      description: `The columns shown when you open the ${lower} table.`,
      keywords: ["columns", "visibility", "hide", "show", kind],
      scopes: CASCADE_SCOPES,
      schema: z.record(z.string(), z.boolean()),
      default: {},
      control: { kind: "custom", component: "table-columns" },
      audience: "all",
    }),
    defineSetting({
      key: `tables.${kind}Sort`,
      group: "tables",
      label: `${label}: sort`,
      description: `The order rows are in when you open the ${lower} table.`,
      keywords: ["sort", "order", kind],
      scopes: CASCADE_SCOPES,
      schema: z.string(),
      default: "",
      control: { kind: "custom", component: "table-sort" },
      audience: "all",
    }),
    defineSetting({
      key: `tables.${kind}Grouping`,
      group: "tables",
      label: `${label}: grouping`,
      description: `What rows are grouped by when you open the ${lower} table.`,
      keywords: ["grouping", "group by", kind],
      scopes: CASCADE_SCOPES,
      schema: z.string(),
      default: "",
      control: { kind: "custom", component: "table-grouping" },
      audience: "all",
    }),
  ];
}

/**
 * A board kind's `View` key. Kept out of {@link kindSettings} so its return
 * type only ever names `track`/`collection` — folding it into a conditional
 * branch there once made every kind's key type include `tables.sessionView`,
 * since a function's return type covers every branch it could take, not just
 * the one a given call site's argument narrows to.
 */
function boardViewSetting(kind: (typeof BOARD_KINDS)[number]) {
  const label = TABLE_KIND_LABELS[kind];
  const lower = label.toLowerCase();
  return defineSetting({
    key: `tables.${kind}View`,
    group: "tables",
    label: `${label}: view`,
    description: `Open the ${lower} table as a list or a board.`,
    keywords: ["view", "board", "list", kind],
    scopes: CASCADE_SCOPES,
    schema: z.enum(["list", "board"]),
    default: "list",
    control: {
      kind: "select",
      options: optionsOf({ list: "List", board: "Board" }),
    },
    audience: "all",
  });
}

export const settings = [
  ...TABLE_KINDS.flatMap(kindSettings),
  ...BOARD_KINDS.map(boardViewSetting),
  defineSetting({
    key: "tables.archived",
    group: "tables",
    label: "Archived tracks",
    description:
      "Hide archived tracks from the tracks table, include them, or show only them.",
    keywords: ["archived", "archive", "tracks"],
    scopes: CASCADE_SCOPES,
    schema: z.enum(["hide", "include", "only"]),
    default: "hide",
    control: {
      kind: "select",
      options: optionsOf({
        hide: "Hidden",
        include: "Included",
        only: "Archived only",
      }),
    },
    audience: "all",
  }),
  defineSetting({
    key: "tables.defaultSavedView",
    group: "tables",
    label: "Default saved views",
    description:
      "The saved view each table opens with, per project. Choose one from a table's Views menu.",
    keywords: ["saved view", "default", "views"],
    // A per-project default at user scope has no place in the ordinary
    // cascade (project scope would shadow every project's default at once),
    // so this key is user-only and shaped as a projectId -> kind -> saved
    // view id map instead. The per-kind sort/columns/view/grouping keys above
    // still cascade user > project > instance for a project's conventions.
    scopes: ["user"],
    schema: z.record(
      z.string(),
      z.partialRecord(z.enum(TABLE_KINDS), z.number().int())
    ),
    default: {},
    control: { kind: "custom", component: "table-default-views" },
    audience: "all",
  }),
  defineSetting({
    key: "tables.lastLayouts",
    group: "tables",
    label: "Remembered layouts",
    description:
      "Each table opens with the columns, sort and grouping you last gave it, per project. Changing a default above, or Reset view on the table, starts that table afresh.",
    keywords: ["remember", "last used", "layout", "columns", "sort"],
    // Written by the tables themselves; user-only for the reason
    // `tables.defaultSavedView` is. A value is the table's URL query.
    scopes: ["user"],
    lockable: false,
    schema: z.record(
      z.string(),
      z.partialRecord(z.enum(TABLE_PLACES), z.string().max(4000))
    ),
    default: {},
    control: { kind: "custom", component: "table-layouts" },
    audience: "all",
  }),
  defineSetting({
    key: "tables.rowsPerLoad",
    group: "tables",
    label: "Rows per load",
    description: "How many rows a table loads at a time.",
    keywords: ["rows", "page size", "load more", "pagination"],
    scopes: CASCADE_SCOPES,
    schema: z.number().int().min(10).max(200),
    default: 50,
    control: { kind: "number", min: 10, max: 200, step: 10 },
    audience: "all",
  }),
  defineSetting({
    key: "tables.thumbnails",
    group: "tables",
    label: "Thumbnails",
    description: "Show cover art beside titles.",
    keywords: ["thumbnails", "artwork", "cover", "image"],
    scopes: CASCADE_SCOPES,
    schema: z.boolean(),
    default: true,
    control: { kind: "toggle" },
    audience: "all",
  }),
  defineSetting({
    key: "tables.pinnedIdentityColumn",
    group: "tables",
    label: "Pin the title column",
    description: "Keep titles in view when you scroll a table sideways.",
    keywords: ["pin", "sticky", "title", "column"],
    scopes: CASCADE_SCOPES,
    schema: z.boolean(),
    default: true,
    control: { kind: "toggle" },
    audience: "all",
  }),
  defineSetting({
    key: "tables.hoverPlay",
    group: "tables",
    label: "Play button",
    description: "Show a row's play button always, or only under the pointer.",
    keywords: ["hover", "play", "hoverplay"],
    scopes: CASCADE_SCOPES,
    schema: z.enum(["hover", "always"]),
    default: "hover",
    control: {
      kind: "select",
      options: optionsOf({ hover: "On hover", always: "Always" }),
    },
    audience: "all",
  }),
  defineSetting({
    key: "tables.rowClick",
    group: "tables",
    label: "Row click",
    description: "Clicking a row opens its page, or a panel beside the table.",
    keywords: ["row click", "peek", "open", "navigate"],
    scopes: CASCADE_SCOPES,
    schema: z.enum(["open", "peek"]),
    default: "peek",
    control: {
      kind: "select",
      options: optionsOf({ open: "Opens the page", peek: "Peeks the row" }),
    },
    audience: "all",
  }),
  defineSetting({
    key: "tables.dateColumns",
    group: "tables",
    label: "Date columns",
    description: "Show dates as “3 days ago”, or as the date.",
    keywords: ["date", "time", "relative", "absolute"],
    scopes: CASCADE_SCOPES,
    schema: z.enum(["relative", "absolute"]),
    default: "relative",
    control: {
      kind: "select",
      options: optionsOf({ relative: "Relative", absolute: "Absolute" }),
    },
    audience: "all",
  }),
];
