import "server-only";

import { getReceivedInvites } from "@/actions/received-invites";
import { isActionError } from "@workspace/api/lib/action-result";
import { cache } from "react";

/** The invites waiting for the signed-in user; none when they could not be
 *  read, since they are only ever an extra on the page that shows them. */
export const cachedReceivedInvites = cache(async () => {
  const invites = await getReceivedInvites();
  return isActionError(invites) ? [] : invites;
});
