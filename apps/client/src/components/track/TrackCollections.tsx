"use client";

import { AppLink } from "@/components/navigation/AppLink";
import { removeTracksFromCollection } from "@/entities/collection/membership";
import { useProjectRole } from "@/hooks/use-project-role";
import { toastActionResult } from "@/lib/action-toast";
import { useFeedbackPolicy } from "@/lib/policies/provider";
import { hrefFromParsedRoute } from "@/lib/utils";
import { X } from "@backshelf/icons";
import type { Collection } from "@workspace/api/api";
import { IconButton } from "@workspace/ui/components/icon-button";
import { MetadataItem } from "@workspace/ui/components/layout/metadata-item";
import { REVEAL_ON_HOVER } from "@workspace/ui/lib/shell";
import { cn } from "@workspace/ui/lib/utils";
import { useRouter } from "next/navigation";
import { useState } from "react";

/**
 * The collections a track is on, each a link, and for an editor a way to take
 * the track off it. The track itself is never touched.
 */
export function TrackCollections({
  projectId,
  trackId,
  title,
  collections,
  viaCollectionId,
}: {
  projectId: number;
  trackId: number;
  title: string;
  collections: Pick<Collection, "id" | "title">[];
  /** The collection this page was reached through, when there is one. */
  viaCollectionId?: number;
}) {
  const canEdit = useProjectRole()?.can("editor") ?? false;
  const { undoWindowMs } = useFeedbackPolicy();
  const router = useRouter();
  const [removingId, setRemovingId] = useState<number | null>(null);

  const remove = async (collectionId: number) => {
    setRemovingId(collectionId);
    try {
      toastActionResult(
        await removeTracksFromCollection({
          collectionId,
          trackIds: [trackId],
          title,
          // A URL that reaches the track through the collection it just left
          // no longer exists, so the page moves to the track's own.
          router:
            collectionId === viaCollectionId
              ? {
                  refresh: () =>
                    router.replace(
                      hrefFromParsedRoute({ kind: "track", trackId }, projectId)
                    ),
                }
              : router,
        }),
        undoWindowMs
      );
    } finally {
      setRemovingId(null);
    }
  };

  return collections.map((collection) => (
    <div
      key={collection.id}
      className="group flex items-center justify-between gap-2"
    >
      <MetadataItem>
        <AppLink
          href={hrefFromParsedRoute(
            { kind: "collection", collectionId: collection.id },
            projectId
          )}
        >
          {collection.title}
        </AppLink>
      </MetadataItem>
      {canEdit && (
        <IconButton
          aria-label={`Remove from ${collection.title}`}
          disabled={removingId !== null}
          onClick={() => void remove(collection.id)}
          className={cn(REVEAL_ON_HOVER, "shrink-0")}
        >
          <X />
        </IconButton>
      )}
    </div>
  ));
}
