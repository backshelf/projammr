"use client";

import {
  acceptReceivedInvite,
  declineReceivedInvite,
} from "@/actions/received-invites";
import { hrefFromParsedRoute } from "@/lib/utils";
import type { ReceivedInvite } from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

/** Accepting an invite, which opens its project, and declining one. */
export function useAnswerInvite() {
  const router = useRouter();
  const [answering, setAnswering] = useState<number | null>(null);

  const answer = async (invite: ReceivedInvite, run: () => Promise<void>) => {
    if (answering !== null) return;
    setAnswering(invite.id);
    try {
      await run();
    } catch {
      toast.error("Couldn't answer the invite. Try again.");
    } finally {
      setAnswering(null);
    }
  };

  const accept = (invite: ReceivedInvite) =>
    answer(invite, async () => {
      const result = await acceptReceivedInvite(invite.id);
      if (isActionError(result)) {
        toast.error(result.error);
        return;
      }
      toast.success(`You've joined ${invite.projectName}`);
      router.push(hrefFromParsedRoute({ kind: "project" }, result.projectId));
    });

  const decline = (invite: ReceivedInvite) =>
    answer(invite, async () => {
      const result = await declineReceivedInvite(invite.id);
      if (isActionError(result)) {
        toast.error(result.error);
        return;
      }
      toast.success(`Declined the invite to ${invite.projectName}`);
    });

  return { answering, accept, decline };
}
