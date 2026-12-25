import {
  hubLayout,
  type HubSearchPage,
} from "@/components/settings-hub/layout";
import { HUB_PANES } from "@/components/settings-hub/panes/catalogue";
import type { HubProject } from "@/components/settings-hub/panes/types";
import { scoreSettings, searchPages } from "@/components/settings-hub/search";
import { settingsHref } from "@/lib/settings/href";
import {
  SETTINGS,
  settingsReceivedBy,
  type SettingKey,
} from "@workspace/settings";

/** A setting as the palette offers it: its row in the hub, and the group it sits in. */
type SettingRowResult = {
  kind: "setting";
  key: SettingKey;
  label: string;
  /** The label of the setting's own group. */
  group: string;
  /**
   * The hub section the row is in. One setting can sit in more than one (a
   * project's value and the instance's default), so the label alone does not
   * say which row this is.
   */
  section: string;
  href: string;
  /** In a group most people never touch, which the palette ranks last. */
  advanced: boolean;
};

/** What the palette finds in the settings hub: a row, or a page and the parts of it. */
export type SettingResult =
  SettingRowResult | ({ kind: "page" } & Omit<HubSearchPage, "command">);

/** A result's identity in a list: its place in the hub, since a setting's key can be there twice. */
export const settingResultKey = ({ href }: SettingResult): string =>
  `setting-${href}`;

/** Where in the hub a result is, its second line. */
export const settingResultPlace = (result: SettingResult): string =>
  [result.section, result.kind === "setting" ? result.group : result.page]
    .filter(Boolean)
    .join(" · ");

/**
 * Every setting the caller can open in the hub, as a palette result that
 * opens the hub at its row in its own group, then every page of the hub that
 * no palette command opens already. The hub's own layout for this caller
 * decides, so each is offered exactly where the hub would show it: an
 * admin-only setting, or one in the Instance section, to an instance admin;
 * one in the Project section with a project. `project` is the one the hub
 * resolves its pages with outside the Project section, the current project.
 */
export function settingResults({
  isAdmin,
  project,
}: {
  isAdmin: boolean;
  project: HubProject | null;
}): SettingResult[] {
  const visible = new Set<string>(
    settingsReceivedBy(isAdmin).map(({ key }) => key)
  );
  const { sections, pages } = hubLayout({
    visible,
    isAdmin,
    project,
    panes: HUB_PANES,
  });

  const settings = sections.flatMap((section) =>
    section.entries.flatMap((entry): SettingRowResult[] =>
      entry.kind === "group"
        ? entry.rows
            .filter(({ key }) => SETTINGS[key].group === entry.id)
            .map(({ key }) => ({
              kind: "setting",
              key,
              label: SETTINGS[key].label,
              group: entry.label,
              section: section.label,
              href: settingsHref({
                section: section.id,
                projectId: project?.id,
                group: entry.id,
                key,
              }),
              advanced: entry.advanced ?? false,
            }))
        : []
    )
  );

  return [
    ...settings,
    ...pages
      .filter(({ command }) => command === undefined)
      .map((page) => ({ kind: "page" as const, ...page })),
  ];
}

/** A result, and whether its name or keywords matched rather than its description alone. */
type ScoredResult = { entry: SettingResult; strong: boolean };

/** The results that match, pages first; a match on a setting's description alone is marked weak. */
export function matchScoredSettingResults(
  results: readonly SettingResult[],
  query: string
): ScoredResult[] {
  return [
    ...searchPages(
      results.filter((result) => result.kind === "page"),
      query
    ).map((entry) => ({ entry, strong: true })),
    ...scoreSettings(
      results.filter((result) => result.kind === "setting"),
      query
    ),
  ];
}
