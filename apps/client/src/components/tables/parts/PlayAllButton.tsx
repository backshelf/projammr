"use client";

import { usePlayList } from "@/components/music-player/PlayList";
import { Play } from "@backshelf/icons";
import { Button } from "@workspace/ui/components/button";
import { Spinner } from "@workspace/ui/components/spinner";
import { useState } from "react";

import { useDataTableConfig } from "../data-table-context";

/** Plays the table's whole list from the top, in the order it shows. */
export function PlayAllButton() {
  const list = usePlayList();
  const { hasRows } = useDataTableConfig();
  const [pending, setPending] = useState(false);
  if (!list) return null;

  const play = async () => {
    setPending(true);
    try {
      await list.play();
    } finally {
      setPending(false);
    }
  };

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="coarse:min-h-11"
      disabled={pending || !hasRows}
      aria-busy={pending || undefined}
      onClick={() => void play()}
    >
      {pending ? (
        <Spinner aria-hidden data-icon="inline-start" />
      ) : (
        <Play aria-hidden data-icon="inline-start" />
      )}
      Play all
    </Button>
  );
}
