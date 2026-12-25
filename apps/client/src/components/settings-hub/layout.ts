import { roleSatisfies } from "@/lib/roles";
import { settingsHref } from "@/lib/settings/href";
import type { SettingsWriteScope } from "@/lib/settings/provider";
import {
  GROUPS,
  SETTINGS,
  type RegisteredSetting,
  type SettingSection,
} from "@workspace/settings";
import { commonGroup, memberDefaultsGroup } from "./generated-groups";
import type { HubPaneInfo, HubProject } from "./panes/types";
import type { HubRowRef } from "./types";

/** A group of rows in a section: one the registry declares, or one the hub generates from it. */
export type HubGroupEntry = {
  kind: "group";
  id: string;
  label: string;
  description?: string;
  order: number;
  /** Listed under "Advanced" in the nav, and ranked last by the search. */
  advanced?: boolean;
  /** Its rows also sit in the groups they are declared in, where the search finds them. */
  gathered?: boolean;
  /** The rows under heads of their own, for a group too long to read as one list. */
  parts?: { id: string; label: string; rows: HubRowRef[] }[];
  rows: HubRowRef[];
};

/** A pane in a section, from the catalogue. */
type HubPaneEntry = {
  kind: "pane";
  id: string;
  label: string;
  description?: string;
  order: number;
  advanced?: undefined;
};

/** One page of the hub, and where it is. */
type HubEntry = (HubGroupEntry | HubPaneEntry) & { href: string };

/** One section of the hub as the caller sees it. */
export type HubSectionView = {
  id: SettingSection;
  label: string;
  /** A line under the label: the project a Project section is for. */
  detail?: string;
  /** The section's own URL, which opens its first page. */
  href: string;
  /** Its pages, a group or a pane each: in `order`, the advanced ones last. */
  entries: HubEntry[];
};

/** A row the hub's search can find, and where it lives. */
export type HubSearchEntry = HubRowRef & {
  section: string;
  group: string;
  /** The group's page in its section. */
  groupHref: string;
  advanced: boolean;
};

/** A pane, or a part of one, that a search can find, and where it lives. */
export type HubSearchPage = {
  label: string;
  keywords: readonly string[];
  section: string;
  /** The pane a part is in; absent on the pane itself. */
  page?: string;
  /** The palette command that opens it, on a pane that has one. */
  command?: string;
  href: string;
};

/** What decides the hub's shape for one caller. */
export type HubContext = {
  /** The keys the hub read returned: every setting the caller receives. */
  visible: ReadonlySet<string>;
  isAdmin: boolean;
  /** The project the page is resolved with: the URL's in the Project section, else the current one. */
  project: HubProject | null;
  panes: readonly HubPaneInfo[];
};

type SectionSpec = {
  id: SettingSection;
  label: string;
  /** The scope the section's rows write; absent where the hub writes none. */
  scope?: SettingsWriteScope;
  /** The groups the hub generates for the section, beside the declared ones. */
  generated?(context: HubContext): HubGroupEntry[];
  /** The line under the section's label in the nav. */
  detail?(context: HubContext): string | undefined;
  shown(context: HubContext): boolean;
  /** Whether the caller sees one of the section's panes. */
  sees(pane: HubPaneInfo, context: HubContext): boolean;
};

const everyPane = () => true;

/** The four sections, in the order the nav lists them. */
const SECTIONS: readonly SectionSpec[] = [
  {
    id: "personal",
    label: "Personal",
    scope: "user",
    generated: ({ visible, project }) => [
      commonGroup(
        visible,
        project
          ? `The settings people change most, shown as they apply in ${project.name}. Yours, wherever you sign in.`
          : "The settings people change most. Yours, wherever you sign in."
      ),
    ],
    shown: () => true,
    sees: everyPane,
  },
  {
    id: "project",
    label: "Project",
    scope: "project",
    generated: ({ visible }) => [
      memberDefaultsGroup(
        "project",
        "What every member of this project starts with until they choose their own. Lock one to hold it for everyone here.",
        visible
      ),
    ],
    detail: ({ project }) => project?.name,
    shown: ({ project }) => project !== null,
    sees: (pane, { project }) =>
      project !== null &&
      (pane.minRole === undefined || roleSatisfies(project.role, pane.minRole)),
  },
  {
    id: "instance",
    label: "Instance",
    scope: "instance",
    generated: ({ visible }) => [
      memberDefaultsGroup(
        "instance",
        "What every member of this instance starts with until they, or their project, choose otherwise. Lock one to hold it for everyone.",
        visible
      ),
      ...instanceProjectGroups(visible),
    ],
    shown: ({ isAdmin }) => isAdmin,
    sees: everyPane,
  },
  {
    id: "devices",
    label: "Machines",
    shown: () => true,
    sees: everyPane,
  },
];

const DEFINITIONS: readonly RegisteredSetting[] = Object.values(SETTINGS);

/** A declared group's rows at `scope`: its settings the caller receives that take a value there. */
function declaredGroup(
  group: (typeof GROUPS)[number],
  scope: SettingsWriteScope,
  visible: ReadonlySet<string>
): HubGroupEntry {
  return {
    kind: "group",
    id: group.id,
    label: group.label,
    ...(group.description === undefined
      ? {}
      : { description: group.description }),
    order: group.order,
    ...(group.advanced ? { advanced: true } : {}),
    rows: DEFINITIONS.filter(
      (definition) =>
        definition.group === group.id &&
        definition.scopes.includes(scope) &&
        visible.has(definition.key)
    ).map((definition) => ({ key: definition.key, scope })),
  };
}

/**
 * The groups the registry declares for `section`, in order, each with its
 * rows at `scope`; a group with no row there is left out.
 */
function declaredGroups(
  section: SettingSection,
  scope: SettingsWriteScope,
  visible: ReadonlySet<string>
): HubGroupEntry[] {
  return GROUPS.filter((group) => group.section === section)
    .map((group) => declaredGroup(group, scope, visible))
    .filter((group) => group.rows.length > 0)
    .sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : 1));
}

/** Sorts the Instance section's project groups after Member defaults (order 1000). */
const INSTANCE_PROJECT_GROUP_OFFSET = 1000;

const PROJECT_ONLY_COMPONENTS: ReadonlySet<string> = new Set([
  "project-status",
  "project-labels",
]);

/**
 * Project keys with no instance-wide value, derived from `@workspace/settings`
 * metadata: either the setting omits the `"instance"` scope or its custom
 * control reads project-scoped vocabularies (`project-status`,
 * `project-labels`), which the Instance section lacks.
 */
const PER_PROJECT_KEYS: ReadonlySet<string> = new Set(
  DEFINITIONS.filter(
    (setting) =>
      !setting.scopes.includes("instance") ||
      (setting.control.kind === "custom" &&
        PROJECT_ONLY_COMPONENTS.has(setting.control.component))
  ).map((setting) => setting.key)
);

/** The Project section's groups as rows at `instance`, after Member defaults, without the per-project keys. */
function instanceProjectGroups(visible: ReadonlySet<string>): HubGroupEntry[] {
  const shared = new Set(
    [...visible].filter((key) => !PER_PROJECT_KEYS.has(key))
  );
  return declaredGroups("project", "instance", shared).map((group) => ({
    ...group,
    order: INSTANCE_PROJECT_GROUP_OFFSET + group.order,
  }));
}

/** Advanced pages after the rest, each half by `order`, ties by id. */
const byPlace = (
  a: HubGroupEntry | HubPaneEntry,
  b: HubGroupEntry | HubPaneEntry
) =>
  Number(a.advanced ?? false) - Number(b.advanced ?? false) ||
  a.order - b.order ||
  (a.id < b.id ? -1 : 1);

const panesOf = (spec: SectionSpec, context: HubContext) =>
  context.panes.filter(
    (pane) => pane.section === spec.id && spec.sees(pane, context)
  );

function entriesOf(
  spec: SectionSpec,
  context: HubContext
): (HubGroupEntry | HubPaneEntry)[] {
  const { scope } = spec;
  const groups = [
    ...(scope === undefined
      ? []
      : declaredGroups(spec.id, scope, context.visible)),
    ...(spec.generated?.(context) ?? []),
  ];
  const entries = [
    ...groups.filter((group) => group.rows.length > 0),
    ...panesOf(spec, context).map(
      ({ id, label, description, order }): HubPaneEntry => ({
        kind: "pane",
        id,
        label,
        ...(description === undefined ? {} : { description }),
        order,
      })
    ),
  ].sort(byPlace);

  const ids = new Set<string>();
  for (const { id } of entries) {
    if (ids.has(id)) {
      throw new Error(
        `The ${spec.id} settings section has two groups or panes called "${id}"`
      );
    }
    ids.add(id);
  }
  return entries;
}

/**
 * The hub as one caller sees it: the sections they may open, each with the
 * groups that hold a setting they receive and the panes their role sees, and
 * every row (`index`) and pane (`pages`) the search can find. A section the
 * caller cannot open is not here, so nothing of it is in the search either.
 */
export function hubLayout(context: HubContext): {
  sections: HubSectionView[];
  index: HubSearchEntry[];
  pages: HubSearchPage[];
} {
  const projectId = context.project?.id;
  const shown = SECTIONS.filter((spec) => spec.shown(context));
  const sections = shown.map((spec): HubSectionView => {
    const section = spec.id;
    const detail = spec.detail?.(context);
    return {
      id: section,
      label: spec.label,
      ...(detail === undefined ? {} : { detail }),
      href: settingsHref({ section, projectId }),
      entries: entriesOf(spec, context).map((entry) => ({
        ...entry,
        href: settingsHref({ section, projectId, group: entry.id }),
      })),
    };
  });

  const index = sections.flatMap((section) =>
    section.entries.flatMap((entry) =>
      entry.kind === "group" && !entry.gathered
        ? entry.rows.map((row) => ({
            ...row,
            section: section.label,
            group: entry.label,
            groupHref: entry.href,
            advanced: entry.advanced ?? false,
          }))
        : []
    )
  );

  const pages = shown.flatMap((spec) =>
    panesOf(spec, context).flatMap((pane): HubSearchPage[] => {
      const place = { section: spec.id, projectId, group: pane.id };
      return [
        {
          label: pane.label,
          keywords: pane.keywords,
          section: spec.label,
          href: settingsHref(place),
          ...(pane.command === undefined ? {} : { command: pane.command }),
        },
        ...(pane.topics ?? []).map(({ label, keywords, anchor }) => ({
          label,
          keywords,
          section: spec.label,
          page: pane.label,
          href: settingsHref({ ...place, key: anchor }),
        })),
      ];
    })
  );

  return { sections, index, pages };
}
