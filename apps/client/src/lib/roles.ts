import type { MemberRole } from "@workspace/api/api";

export { roleSatisfies } from "@workspace/settings";

/** What a member of each role can do, to read after "can". */
export const ROLE_CAN: Record<MemberRole, string> = {
  viewer: "open, play and comment on everything",
  editor: "add, change and delete music, and make share links",
  admin: "do all an editor can, and manage members",
  owner: "do everything, including deleting the project",
};
