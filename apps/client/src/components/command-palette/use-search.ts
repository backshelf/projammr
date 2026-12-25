"use client";
import { browserApi } from "@/lib/browser-api";
import {
  isActionError,
  toActionResult,
} from "@workspace/api/lib/action-result";
import type {
  ActionError,
  SearchResult,
  SearchResultType,
} from "@workspace/api/api";
import { useEffect, useState } from "react";

export type { SearchResult };

export const DEBOUNCE_MS = 100;

export type SearchOptions = {
  types?: readonly SearchResultType[];
  limit?: number;
};

/**
 * Aborting an in-flight request rejects the underlying fetch, so the rejection
 * is caught here and reported as an error the caller discards once it sees the
 * signal is aborted.
 */
export async function clientSearchProject(
  projectId: number,
  q: string,
  signal: AbortSignal,
  options: SearchOptions = {}
): Promise<SearchResult[] | ActionError> {
  if (options.types && options.types.length === 0) return [];
  try {
    const res = await browserApi.GET("/api/projects/{id}/search", {
      params: {
        path: { id: String(projectId) },
        query: {
          q,
          ...(options.types ? { types: options.types.join(",") } : {}),
          ...(options.limit ? { limit: options.limit } : {}),
        },
      },
      signal,
    });

    return toActionResult(res, "Failed to search");
  } catch {
    return { error: "Failed to search" };
  }
}

/** Tracks and collections by title in the caller's other projects, each with its project's name for a subtitle. */
export async function searchOtherProjects(
  q: string,
  except: number | undefined,
  signal: AbortSignal
): Promise<SearchResult[] | null> {
  const { data } = await browserApi.GET("/api/me/search", {
    params: { query: { q, except } },
    signal,
  });
  return data ?? null;
}

/**
 * Debounced, keystroke-rate search against one project. Each new query aborts
 * the previous request so slower earlier keystrokes never overwrite fresher
 * results.
 *
 * While a new query is in flight the previous settled results stay on screen
 * (with `isLoading: true`) so the list never flickers blank between keystrokes.
 * When a request fails (for example offline), `hasError` is set while callers
 * keep local 0ms results visible.
 */
export function useSearch(
  projectId: number | undefined,
  query: string,
  options: SearchOptions & { enabled?: boolean } = {}
) {
  const { enabled = true, limit } = options;
  const hasExplicitEmptyTypes =
    options.types !== undefined && options.types.length === 0;
  const typesKey = options.types?.join(",");
  const trimmed = query.trim();
  const active =
    Boolean(projectId) &&
    trimmed.length > 0 &&
    enabled &&
    !hasExplicitEmptyTypes;
  const requestKey = active
    ? JSON.stringify([projectId, trimmed, typesKey, limit])
    : null;

  const [settled, setSettled] = useState<{
    requestKey: string;
    results: SearchResult[];
    hasError: boolean;
  } | null>(null);

  if (!active && settled) setSettled(null);

  useEffect(() => {
    if (!active || !projectId) return;

    const controller = new AbortController();
    const key = JSON.stringify([projectId, trimmed, typesKey, limit]);

    const timeout = setTimeout(async () => {
      const data = await clientSearchProject(
        projectId,
        trimmed,
        controller.signal,
        {
          types: typesKey
            ? (typesKey.split(",") as SearchResultType[])
            : undefined,
          limit,
        }
      );
      if (controller.signal.aborted) return;

      const failed = isActionError(data);
      setSettled({
        requestKey: key,
        results: failed ? [] : data,
        hasError: failed,
      });
    }, DEBOUNCE_MS);

    return () => {
      clearTimeout(timeout);
      controller.abort();
    };
  }, [active, projectId, trimmed, typesKey, limit]);

  return {
    results: active ? (settled?.results ?? []) : [],
    isLoading: requestKey !== null && settled?.requestKey !== requestKey,
    hasError:
      active && settled?.requestKey === requestKey ? settled.hasError : false,
  };
}
