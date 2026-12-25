"use client";

import { collectionToPlayable } from "@/components/music-player/play-track";
import {
  useCurrentTrack,
  usePlayerActions,
  useQueueOrigin,
} from "@/components/music-player/player-hooks";
import { usePlaybackPolicy } from "@/lib/policies/provider";
import { Button } from "@workspace/ui/components/button";
import { Spinner } from "@workspace/ui/components/spinner";
import { cn } from "@workspace/ui/lib/utils";
import { useState } from "react";

/**
 * What Up next shows with nothing after the playing track. A track played on
 * its own still knows the collection it is on, so the rest of that collection
 * is offered here rather than implied by the heading.
 */
export function QueueEmpty({ className }: { className?: string }) {
  const current = useCurrentTrack();
  const origin = useQueueOrigin();
  const { playRest } = usePlayerActions();
  const { versionToPlay } = usePlaybackPolicy();
  const [loading, setLoading] = useState(false);

  const collectionId = current?.collectionId;
  const album = current?.album;
  const offersRest =
    collectionId != null &&
    album != null &&
    origin?.collectionId !== collectionId;

  const playTheRest = async () => {
    if (collectionId == null) return;
    setLoading(true);
    try {
      const items = await collectionToPlayable(collectionId, versionToPlay);
      if (items) playRest(items, { collectionId, name: album ?? null });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className={cn("flex flex-col items-center gap-2", className)}>
      <p className={"text-center font-mono text-micro text-ink-faint"}>
        {current ? "Nothing queued after this track" : "Nothing queued"}
      </p>
      {offersRest && (
        <Button
          variant={"outline"}
          size={"sm"}
          disabled={loading}
          aria-busy={loading}
          onClick={playTheRest}
          className={"max-w-full"}
        >
          {loading && <Spinner />}
          <span className={"min-w-0 truncate"}>Play the rest of {album}</span>
        </Button>
      )}
    </div>
  );
}
