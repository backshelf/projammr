"use client";

import {
  getSessionDeepDiff,
  type SessionDeepDiffResponse,
} from "@/lib/client-api";
import { isActionError } from "@workspace/api/lib/action-result";
import type { DeepDiff } from "@workspace/session-diff";
import type { DeepDiffOutlineProps } from "@workspace/ui/components/session-structure/deep-diff-details";
import { useCallback, useEffect, useRef, useState } from "react";

type CachedEntry =
  | { status: "ok"; diff: DeepDiff; reason: null }
  | { status: "pruned"; diff: null; reason: string }
  | { status: "unavailable"; diff: null; reason: string };

type PendingState = {
  key: string;
  status: "loading" | "error";
  reason: string | null;
};

type InFlightRequest = {
  key: string;
  controller: AbortController;
  requestId: number;
};

const MAX_CACHE_ENTRIES = 64;
const DISABLED_PROPS: DeepDiffOutlineProps = {};

function cacheKeyOf(
  sessionId: number | null | undefined,
  fromRef: string | null | undefined,
  toRef: string | null | undefined
): string | null {
  if (sessionId == null || !fromRef || !toRef) return null;
  return `${sessionId}\0${fromRef}\0${toRef}`;
}

function toCachedEntry(response: SessionDeepDiffResponse): CachedEntry {
  if (response.status === "ok") {
    return { status: "ok", diff: response.diff, reason: null };
  }
  return { status: response.status, diff: null, reason: response.reason };
}

function withCachedEntry(
  prev: ReadonlyMap<string, CachedEntry>,
  key: string,
  entry: CachedEntry
): Map<string, CachedEntry> {
  const next = new Map(prev);
  next.delete(key);
  next.set(key, entry);
  if (next.size > MAX_CACHE_ENTRIES) {
    const oldest = next.keys().next().value;
    if (oldest !== undefined) next.delete(oldest);
  }
  return next;
}

function isAbortError(error: unknown): boolean {
  if (typeof DOMException !== "undefined" && error instanceof DOMException) {
    return error.name === "AbortError";
  }
  return error instanceof Error && error.name === "AbortError";
}

/**
 * Lazy deep-diff fetcher for `SaveDiffCard` / `StructureOutline`.
 *
 * Starts `"idle"` with zero network requests on mount; fetches only when
 * `onRequestDeepDiff` is triggered (e.g. on first track expansion or error
 * retry). Resolved server answers (`"ok"`, `"pruned"`, `"unavailable"`) are
 * cached in memory per `(sessionId, fromRef, toRef)`. Switching sessions,
 * branches, saves, or commits aborts and ignores any stale in-flight request.
 */
export function useSessionDeepDiff(
  sessionId: number | null | undefined,
  fromRef: string | null | undefined,
  toRef: string | null | undefined
): DeepDiffOutlineProps {
  const key = cacheKeyOf(sessionId, fromRef, toRef);

  const [cache, setCache] = useState<ReadonlyMap<string, CachedEntry>>(
    () => new Map()
  );
  const [pending, setPending] = useState<PendingState | null>(null);

  const inFlightRef = useRef<InFlightRequest | null>(null);
  const requestSeqRef = useRef(0);

  useEffect(() => {
    return () => {
      if (inFlightRef.current) {
        inFlightRef.current.controller.abort();
        inFlightRef.current = null;
      }
      setPending((prev) => (prev?.key === key ? null : prev));
    };
  }, [key]);

  const request = useCallback(() => {
    if (key == null || sessionId == null || !fromRef || !toRef) return;
    if (cache.has(key)) return;
    if (inFlightRef.current?.key === key) return;

    inFlightRef.current?.controller.abort();
    const controller = new AbortController();
    const requestId = ++requestSeqRef.current;
    inFlightRef.current = { key, controller, requestId };

    setPending({ key, status: "loading", reason: null });

    void getSessionDeepDiff(sessionId, fromRef, toRef, {
      signal: controller.signal,
    })
      .then((result) => {
        if (
          controller.signal.aborted ||
          inFlightRef.current?.requestId !== requestId
        ) {
          return;
        }
        inFlightRef.current = null;

        if (isActionError(result)) {
          setPending({ key, status: "error", reason: result.error });
          return;
        }

        const entry = toCachedEntry(result);
        setCache((prev) => withCachedEntry(prev, key, entry));
        setPending((prev) => (prev?.key === key ? null : prev));
      })
      .catch((error: unknown) => {
        if (
          controller.signal.aborted ||
          isAbortError(error) ||
          inFlightRef.current?.requestId !== requestId
        ) {
          return;
        }
        inFlightRef.current = null;
        setPending({
          key,
          status: "error",
          reason:
            error instanceof Error && error.message
              ? error.message
              : "Failed to load deep diff",
        });
      });
  }, [key, sessionId, fromRef, toRef, cache]);

  if (key == null) return DISABLED_PROPS;

  const cached = cache.get(key);
  if (cached) {
    return {
      deepDiff: cached.diff,
      deepDiffStatus: cached.status,
      deepDiffReason: cached.reason,
      onRequestDeepDiff: request,
    };
  }

  if (pending?.key === key) {
    return {
      deepDiff: null,
      deepDiffStatus: pending.status,
      deepDiffReason: pending.reason,
      onRequestDeepDiff: request,
    };
  }

  return {
    deepDiff: null,
    deepDiffStatus: "idle",
    deepDiffReason: null,
    onRequestDeepDiff: request,
  };
}
