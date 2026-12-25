"use client";

import { assignSession, placeSession } from "@/entities/mutations";
import { toastActionResult } from "@/lib/action-toast";
import { applyMutation, type Mutation } from "@/lib/mutation";
import { useFeedbackPolicy } from "@/lib/policies/provider";
import { isActionError } from "@workspace/api/lib/action-result";
import { useRouter } from "next/navigation";
import { useCallback } from "react";
import { toast } from "sonner";

/** A set and where it is: the track it is on, and whether it is that track's main. */
export type PlacedSet = {
  id: number;
  name: string;
  trackId: number | null;
  main: boolean;
};

/**
 * Moves a set between tracks, each move with an Undo that puts it back on the
 * track it came from with the main flag it had there. `homeHref` is the set's
 * own address, for a page whose address runs through the track the set is
 * leaving: it goes there, since the address it is at stops existing.
 */
export function useSetPlace(homeHref?: string) {
  const router = useRouter();
  const { undoWindowMs } = useFeedbackPolicy();

  const run = useCallback(
    <T>(mutation: Mutation<T>) =>
      applyMutation(mutation, {
        refresh: () => (homeHref ? router.replace(homeHref) : router.refresh()),
      }),
    [homeHref, router]
  );

  const settle = useCallback(
    (set: PlacedSet, message: string) =>
      toastActionResult(
        {
          ok: true,
          message,
          undo: async () => {
            const { trackId, main } = set;
            const undone = await run(placeSession(set.id, { trackId, main }));
            return isActionError(undone)
              ? { ok: false, message: undone.error }
              : { ok: true, message: `Put "${set.name}" back` };
          },
        },
        undoWindowMs
      ),
    [run, undoWindowMs]
  );

  /** Links the set to a track, taking it off the one it is on. Whether it worked. */
  const link = useCallback(
    async (set: PlacedSet, trackId: number): Promise<boolean> => {
      const result = await run(assignSession(set.id, { trackId }));
      if (isActionError(result)) {
        toast.error(result.error);
        return false;
      }
      settle(set, `Linked "${set.name}" to "${result.track.title}"`);
      return true;
    },
    [run, settle]
  );

  /** Takes the set off its track, leaving it in the project. Whether it worked. */
  const unlink = useCallback(
    async (set: PlacedSet): Promise<boolean> => {
      const result = await run(
        placeSession(set.id, { trackId: null, main: false })
      );
      if (isActionError(result)) {
        toast.error(result.error);
        return false;
      }
      settle(set, `Unlinked "${set.name}" from its track`);
      return true;
    },
    [run, settle]
  );

  return { link, unlink };
}
