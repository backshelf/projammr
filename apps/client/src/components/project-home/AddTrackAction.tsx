"use client";

import { hrefFromParsedRoute } from "@/lib/utils";
import { SectionAdd } from "@workspace/ui/components/layout/empty-section";
import { useRouter } from "next/navigation";

/** The add line's "+ Track", to the new track form. */
export function AddTrackAction({ projectId }: { projectId: number }) {
  const router = useRouter();
  return (
    <SectionAdd
      onClick={() =>
        router.push(hrefFromParsedRoute({ kind: "track-new" }, projectId))
      }
    >
      Track
    </SectionAdd>
  );
}
