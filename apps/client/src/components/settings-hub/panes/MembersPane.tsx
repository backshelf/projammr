import { getProjectInvites, getProjectMembers } from "@/actions/members";
import SettingsMembers from "@/components/settings/SettingsMembers";
import { redirectIfUnauthorized } from "@/lib/loaded";
import { roleSatisfies } from "@/lib/roles";
import { cachedInstance } from "@/lib/server-data";
import { cachedEffectiveSettings } from "@/lib/settings/server";
import { getCachedSession, sessionUser } from "@/lib/session";
import { isActionError } from "@workspace/api/lib/action-result";
import type { HubPane, HubPaneProps } from "./types";

async function Members({ project }: HubPaneProps) {
  if (!project) return null;
  const { values } = await cachedEffectiveSettings(project.id);
  const seesInvites =
    roleSatisfies(project.role, "admin") ||
    roleSatisfies(project.role, values["project-sharing.whoMayInvite"]);
  const [members, invites, session, instance] = await Promise.all([
    getProjectMembers(project.id),
    seesInvites ? getProjectInvites(project.id) : Promise.resolve([]),
    getCachedSession(),
    cachedInstance(),
  ]);
  if (isActionError(members)) redirectIfUnauthorized(members);
  if (isActionError(invites)) redirectIfUnauthorized(invites);

  return (
    <SettingsMembers
      projectId={project.id}
      projectName={project.name}
      currentUserId={sessionUser(session)?.id ?? ""}
      members={isActionError(members) ? [] : members}
      membersError={isActionError(members) ? members.error : null}
      invites={isActionError(invites) ? [] : invites}
      invitesError={isActionError(invites) ? invites.error : null}
      emailEnabled={isActionError(instance) ? false : instance.emailEnabled}
    />
  );
}

/** Who is in the project, their roles, and the invites still open. */
export const MembersPane: HubPane = {
  id: "members",
  section: "project",
  label: "Members",
  order: 50,
  minRole: "viewer",
  Content: Members,
};
