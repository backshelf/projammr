import type { SettingsWriteScope } from "@/lib/settings/provider";
import {
  GROUPS,
  SETTINGS,
  type RegisteredSetting,
  type SettingGroup,
} from "@workspace/settings";
import type { HubGroupEntry } from "./layout";
import type { HubRowRef } from "./types";

const DEFINITIONS: readonly RegisteredSetting[] = Object.values(SETTINGS);

/** The groups of the Personal section, in the order its nav lists them. */
const PERSONAL_GROUPS: readonly SettingGroup[] = GROUPS.filter(
  (group) => group.section === "personal"
).sort(
  (a, b) =>
    Number(a.advanced ?? false) - Number(b.advanced ?? false) ||
    a.order - b.order
);

/** A group's rows at `scope`: those `wanted`, less any the caller does not receive. */
const rowsOf = (
  group: SettingGroup,
  scope: SettingsWriteScope,
  visible: ReadonlySet<string>,
  wanted: (definition: RegisteredSetting) => boolean = () => true
): HubRowRef[] =>
  DEFINITIONS.filter(
    (definition) =>
      definition.group === group.id &&
      definition.scopes.includes(scope) &&
      visible.has(definition.key) &&
      wanted(definition)
  ).map(({ key }) => ({ key, scope }));

/**
 * The Personal section's first page: the settings the registry marks
 * `common`, in the order of the groups they belong to. The same rows are in
 * those groups, which is where the search sends people.
 */
export function commonGroup(
  visible: ReadonlySet<string>,
  description: string
): HubGroupEntry {
  return {
    kind: "group",
    id: "common",
    label: "Common",
    description,
    order: 0,
    gathered: true,
    rows: PERSONAL_GROUPS.flatMap((group) =>
      rowsOf(group, "user", visible, ({ common }) => common === true)
    ),
  };
}

/** After every group a section declares. */
const MEMBER_DEFAULTS_ORDER = 1000;

/**
 * The "Member defaults" group a section generates from the registry: every
 * personal setting that takes a value at `scope`, written there, each with
 * the lock that holds it for everyone below, in a part for each of the groups
 * they come from. Rows the caller does not receive are left out; with none
 * left the group has no rows, and the hub shows no group with no rows.
 */
export function memberDefaultsGroup(
  scope: SettingsWriteScope,
  description: string,
  visible: ReadonlySet<string>
): HubGroupEntry {
  const parts = PERSONAL_GROUPS.map((group) => ({
    id: group.id,
    label: group.label,
    rows: rowsOf(group, scope, visible),
  })).filter(({ rows }) => rows.length > 0);
  return {
    kind: "group",
    id: "member-defaults",
    label: "Member defaults",
    description,
    order: MEMBER_DEFAULTS_ORDER,
    parts,
    rows: parts.flatMap(({ rows }) => rows),
  };
}
