"use client";

import { clientGetSessionDiff } from "@/lib/client-api";
import { hydrateSaveDiff } from "@/lib/save-diff-wire";
import type { SaveMeta, SessionSaveDiff } from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";
import { diffSave, type SaveDiff } from "@workspace/session-diff";
import type { Formatters } from "@workspace/ui/lib/formatters";
import { useEffect, useMemo, useRef, useState } from "react";

const MAX_CACHE_ENTRIES = 64;

function cacheKeyOf(
  sessionId: number | null,
  fromRef: string | undefined,
  toRef: string | undefined
): string | null {
  if (sessionId == null || !toRef) return null;
  return `${sessionId}\0${fromRef ?? ""}\0${toRef}`;
}

function withCached(
  prev: ReadonlyMap<string, SessionSaveDiff>,
  key: string,
  value: SessionSaveDiff
): Map<string, SessionSaveDiff> {
  const next = new Map(prev);
  next.delete(key);
  next.set(key, value);
  if (next.size > MAX_CACHE_ENTRIES) {
    const oldest = next.keys().next().value;
    if (oldest !== undefined) next.delete(oldest);
  }
  return next;
}

/**
 * Loads the structured comparison diff for two selected saves on demand via
 * `GET /api/sessions/{id}/diff`, with in-memory LRU caching and abort on
 * selection change. When both saves already carry full `meta` in memory,
 * computes locally without a network round trip.
 */
export function useSessionCompareDiff({
  sessionId,
  fromRef,
  toRef,
  comparable,
  fromMeta,
  toMeta,
  toHasMeta,
  capabilities,
  format,
}: {
  sessionId: number | null;
  fromRef: string | undefined;
  toRef: string | undefined;
  comparable: boolean;
  fromMeta: SaveMeta | null | undefined;
  toMeta: SaveMeta | null | undefined;
  toHasMeta: boolean;
  capabilities: readonly string[];
  format: Formatters;
}): {
  diff: SaveDiff | undefined;
  dawVersion: string | null | undefined;
  loading: boolean;
} {
  const canComputeLocally = toMeta != null && (!comparable || fromMeta != null);
  const needsRemote = !canComputeLocally && toHasMeta && toRef != null;
  const key = needsRemote ? cacheKeyOf(sessionId, fromRef, toRef) : null;

  const [cache, setCache] = useState<ReadonlyMap<string, SessionSaveDiff>>(
    () => new Map()
  );
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const requestSeqRef = useRef(0);

  const cachedWire = key != null ? cache.get(key) : undefined;

  useEffect(() => {
    if (key == null || sessionId == null || !toRef || cachedWire != null) {
      return;
    }

    const controller = new AbortController();
    const requestId = ++requestSeqRef.current;

    void clientGetSessionDiff(sessionId, {
      from: fromRef,
      to: toRef,
      signal: controller.signal,
    })
      .then((res) => {
        if (controller.signal.aborted || requestSeqRef.current !== requestId) {
          return;
        }
        if (isActionError(res)) {
          setFailedKey(key);
        } else {
          setFailedKey((prev) => (prev === key ? null : prev));
          setCache((prev) => withCached(prev, key, res));
        }
      })
      .catch(() => {
        if (controller.signal.aborted || requestSeqRef.current !== requestId) {
          return;
        }
        setFailedKey(key);
      });

    return () => {
      controller.abort();
    };
  }, [key, sessionId, fromRef, toRef, cachedWire]);

  const diff = useMemo(() => {
    if (canComputeLocally && toMeta != null) {
      return diffSave(
        comparable ? (fromMeta ?? null) : null,
        toMeta,
        capabilities,
        format
      );
    }
    if (cachedWire != null) {
      return hydrateSaveDiff(cachedWire, format);
    }
    return undefined;
  }, [
    canComputeLocally,
    comparable,
    fromMeta,
    toMeta,
    capabilities,
    format,
    cachedWire,
  ]);

  const dawVersion = canComputeLocally
    ? toMeta?.dawVersion
    : cachedWire?.dawVersion;

  return {
    diff,
    dawVersion,
    loading: key != null && cachedWire == null && failedKey !== key,
  };
}
