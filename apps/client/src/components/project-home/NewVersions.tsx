"use client";

import { clientGetNewVersions } from "@/lib/client-api";
import type { Status } from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";
import { Button } from "@workspace/ui/components/button";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import type { TodayRender } from "./playable";
import { RenderRow } from "./RenderRow";

/** The most tracks the new-versions read answers with. */
const MOST = 200;

/**
 * The tracks with new audio, a row each: the newest few the page was served
 * with, then all of them on "Show all".
 */
export function NewVersions({
  rows,
  total,
  since,
  projectId,
  viewerId,
  statuses,
}: {
  rows: TodayRender[];
  /** How many tracks have new audio, of which `rows` may be the first. */
  total: number;
  since: string;
  projectId: number;
  viewerId: string | null;
  statuses?: readonly Status[];
}) {
  const [all, setAll] = useState<TodayRender[] | null>(null);
  const [loading, setLoading] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const focusFromRef = useRef<number | null>(null);

  // A version landing after "Show all" arrives in `rows` first.
  const served = new Set(rows.map((row) => row.trackId));
  const shown = all
    ? [...rows, ...all.filter((row) => !served.has(row.trackId))]
    : rows;

  // The button goes once everything is shown, so focus moves on to the first
  // of the rows it asked for.
  useEffect(() => {
    if (all === null || focusFromRef.current === null) return;
    listRef.current
      ?.querySelectorAll<HTMLElement>("[data-new-version] a")
      [focusFromRef.current]?.focus();
    focusFromRef.current = null;
  }, [all]);

  const showAll = async () => {
    setLoading(true);
    const result = await clientGetNewVersions(projectId, since).catch(
      () => null
    );
    setLoading(false);
    if (result === null || isActionError(result)) {
      toast.error("Couldn't load the other new versions");
      return;
    }
    focusFromRef.current = rows.length;
    setAll(result);
  };

  return (
    <>
      <div ref={listRef}>
        {shown.map((row) => (
          <div key={row.trackId} data-new-version>
            <RenderRow
              row={row}
              projectId={projectId}
              viewerId={viewerId}
              statuses={statuses}
            />
          </div>
        ))}
      </div>
      {all === null && total > rows.length && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={loading}
          onClick={() => void showAll()}
          className="text-micro text-ink-soft hover:text-ink"
        >
          {loading
            ? "Loading…"
            : total > MOST
              ? `Show the newest ${MOST} of ${total}`
              : `Show all ${total}`}
        </Button>
      )}
    </>
  );
}
