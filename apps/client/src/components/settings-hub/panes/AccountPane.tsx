import { getMyApps, getMyHeatmap } from "@/actions/me";
import { cachedFormatters } from "@/lib/formatters";
import { hasSaves, yearHeatmapQuery } from "@/lib/heatmap-range";
import { cachedInstance } from "@/lib/server-data";
import { getCachedSession, sessionUser } from "@/lib/session";
import { isActionError } from "@workspace/api/lib/action-result";
import { WIDEST_PASSWORD_RULE } from "@workspace/ui/lib/password-rule";
import { redirect } from "next/navigation";
import { AccountSections } from "../account/AccountSections";

/** The caller's own account. */
export async function AccountPane() {
  const [session, heatmap, instance, apps] = await Promise.all([
    getCachedSession(),
    cachedFormatters().then(({ timeZone }) =>
      getMyHeatmap(yearHeatmapQuery(timeZone))
    ),
    cachedInstance(),
    getMyApps(),
  ]);
  const user = sessionUser(session);
  if (!user) redirect("/");

  // An instance this page could not read is assumed to have mail: the mailed
  // paths fail loudly and recoverably, where the no-mail paths would ask for a
  // password against a server that may not be answering either. It is also
  // held to the widest password rule, and keeps the deletion section, whose
  // attempt the server refuses on its own if the instance turned it off.
  const read = isActionError(instance) ? null : instance;

  return (
    <AccountSections
      user={user}
      hasSaves={!isActionError(heatmap) && hasSaves(heatmap)}
      emailEnabled={read?.emailEnabled ?? true}
      passwordRule={read ?? WIDEST_PASSWORD_RULE}
      selfDeletion={read?.selfDeletion ?? true}
      apps={isActionError(apps) ? null : apps}
    />
  );
}
