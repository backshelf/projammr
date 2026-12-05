import { z } from "zod";
import { MEMBER_ROLES, type MemberRole } from "./types.js";

/**
 * Project role ranks derived from `MEMBER_ROLES` (ordered highest to lowest).
 * A role satisfies `minRole` when its rank is at least `minRole`'s rank.
 */
const ROLE_RANK = Object.fromEntries(
  MEMBER_ROLES.map((role, index) => [role, MEMBER_ROLES.length - 1 - index])
) as Record<MemberRole, number>;

/** Whether a member with `role` clears a `minRole` requirement. */
export function roleSatisfies(role: MemberRole, minRole: MemberRole): boolean {
  return ROLE_RANK[role] >= ROLE_RANK[minRole];
}

/**
 * Canonical DAW module identifier shape: lowercase alphanumeric and hyphens,
 * 1 to 32 characters (e.g. `"ableton"`, `"reaper"`, `"manual"`).
 */
export const DAW_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,31}$/;

/** Schema validating a DAW module identifier. */
export const dawIdSchema = z
  .string()
  .regex(DAW_ID_PATTERN, 'Must be a lowercase id like "ableton" or "reaper".');

/** Whether `value` is a syntactically valid DAW module identifier. */
export function isDawId(value: string): boolean {
  return DAW_ID_PATTERN.test(value);
}

/** Maximum machine name length in UTF-16 code units, shared with `dit-core::remote::machines::hub_name`. */
export const MACHINE_NAME_MAX_LENGTH = 64;

/**
 * Trims and truncates a machine name to at most {@link MACHINE_NAME_MAX_LENGTH}
 * UTF-16 code units without splitting a UTF-16 surrogate pair.
 */
export function cutMachineName(name: string): string {
  const trimmed = name.trim();
  if (trimmed.length <= MACHINE_NAME_MAX_LENGTH) return trimmed;
  const last = trimmed.charCodeAt(MACHINE_NAME_MAX_LENGTH - 1);
  const next = trimmed.charCodeAt(MACHINE_NAME_MAX_LENGTH);
  const splitsPair =
    last >= 0xd800 && last <= 0xdbff && next >= 0xdc00 && next <= 0xdfff;
  return trimmed.slice(0, MACHINE_NAME_MAX_LENGTH - (splitsPair ? 1 : 0));
}
