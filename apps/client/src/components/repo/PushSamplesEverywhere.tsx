"use client";

import { setProjectPushSamples } from "@/actions/repos";
import { isActionError } from "@workspace/api/lib/action-result";
import { Button } from "@workspace/ui/components/button";
import { useTransition } from "react";
import { toast } from "sonner";

/** Turns "Push samples" on for every repository of the project at once. */
export function PushSamplesEverywhere({ projectId }: { projectId: number }) {
  const [pending, startTransition] = useTransition();

  const turnOn = () =>
    startTransition(async () => {
      const result = await setProjectPushSamples(projectId, true);
      if (isActionError(result)) {
        toast.error(`Failed to update push samples: ${result.error}`);
        return;
      }
      toast.success("Samples upload with the next push of each repository");
    });

  return (
    <Button size="sm" variant="outline" disabled={pending} onClick={turnOn}>
      Push samples for all
    </Button>
  );
}
