"use client";

import { AppLink } from "@/components/navigation/AppLink";
import { useCurrentRoute } from "@/hooks/use-current-route";
import {
  clientGetTrackSessions,
  getSessionArrangement,
  type SessionArrangementResponse,
} from "@/lib/client-api";
import { hrefFromParsedRoute } from "@/lib/utils";
import { isActionError } from "@workspace/api/lib/action-result";
import { useFormat } from "@workspace/ui/components/format-provider";
import { SectionHead } from "@workspace/ui/components/layout/section-head";
import { ArrangementMap } from "@workspace/ui/components/session-structure/arrangement-map";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { useEffect, useState } from "react";

type Drawn = Extract<SessionArrangementResponse, { status: "ok" }>;

/**
 * What `load` answers, once the page is up; undefined until then, null where
 * there is nothing to draw. A read that fails draws nothing too: the map is an
 * extra on a page that stands without it.
 */
function useLoaded<T>(
  load: (signal: AbortSignal) => Promise<T | null>
): T | null | undefined {
  const [value, setValue] = useState<T | null>();
  // Each caller is keyed by what it reads, so one read per mount.
  const [read] = useState(() => load);
  useEffect(() => {
    const controller = new AbortController();
    read(controller.signal).then(
      (next) => {
        if (!controller.signal.aborted) setValue(next);
      },
      () => {
        if (!controller.signal.aborted) setValue(null);
      }
    );
    return () => controller.abort();
  }, [read]);
  return value;
}

async function readArrangement(
  sessionId: number,
  signal: AbortSignal
): Promise<Drawn | null> {
  const result = await getSessionArrangement(sessionId, { signal });
  return !isActionError(result) && result.status === "ok" ? result : null;
}

function DrawnMap({ drawn }: { drawn: Drawn }) {
  const format = useFormat();
  return (
    <ArrangementMap
      arrangement={drawn.arrangement}
      sessionClips={drawn.sessionClips}
      note={
        drawn.newerSaves
          ? `From the save of ${format.dateTime(drawn.savedAt)}`
          : undefined
      }
    />
  );
}

/** A set's arrangement, near the top of its page. */
export function SessionArrangement({ sessionId }: { sessionId: number }) {
  const drawn = useLoaded((signal) => readArrangement(sessionId, signal));
  if (drawn === null) return null;
  return (
    <section>
      <SectionHead>ARRANGEMENT</SectionHead>
      {drawn ? <DrawnMap drawn={drawn} /> : <Skeleton className="h-32" />}
    </section>
  );
}

/**
 * The arrangement of a track's set, its main one or else the one saved last,
 * where a track with no version would show its waveform.
 */
export function TrackArrangement({ trackId }: { trackId: number }) {
  const route = useCurrentRoute();
  const loaded = useLoaded(async (signal) => {
    const sets = await clientGetTrackSessions(trackId);
    // The list comes main first, then last saved.
    const set = isActionError(sets) ? undefined : sets[0];
    if (!set || set.repoId == null) return null;
    const drawn = await readArrangement(set.id, signal);
    // An empty Arrangement says nothing about the song; the set's page does.
    const empty = drawn?.arrangement.tracks.every((t) => t.clips.length === 0);
    return drawn && !empty ? { set, drawn } : null;
  });
  if (!loaded) return null;
  return (
    <div className="mb-3">
      {route && (
        <p className="mb-1 text-micro text-ink-soft">
          Arrangement of{" "}
          <AppLink
            href={hrefFromParsedRoute(
              { kind: "session", sessionId: loaded.set.id, trackId },
              route.projectId
            )}
            className="text-ink underline decoration-rule underline-offset-4 motion-ink hover:decoration-ink-soft"
          >
            {loaded.set.name}
          </AppLink>
        </p>
      )}
      <DrawnMap drawn={loaded.drawn} />
    </div>
  );
}
