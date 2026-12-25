"use client";

import type { ActionError } from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";
import { useCallback, useEffect, useState } from "react";

type DialogLoadStatus = "idle" | "loading" | "error" | "ready";

type DialogLoaderOptions = {
  /** Whether loading should run (e.g. tied to dialog `open` state). Defaults to `true`. */
  enabled?: boolean;
  /** Plain-text message used when a rejected promise or error carries no message. */
  fallbackError?: string;
};

type DialogLoaderState<T> = {
  status: DialogLoadStatus;
  data: T | null;
  error: string | null;
  retry: () => void;
};

const DEFAULT_FALLBACK_ERROR = "Could not load data.";

function extractErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message.trim()) return err.message.trim();
  if (typeof err === "string" && err.trim()) return err.trim();
  return fallback;
}

/**
 * Loads async data for a dialog or picker with explicit `idle`, `loading`,
 * `error`, and `ready` states. Catches both `ActionError` results and rejected
 * promises, ignores stale responses from cancelled attempts, clears prior
 * errors when disabled and reopened, and exposes a single-click `retry()`.
 */
export function useDialogLoader<T>(
  load: () => Promise<T | ActionError>,
  options: DialogLoaderOptions = {}
): DialogLoaderState<T> {
  const { enabled = true, fallbackError = DEFAULT_FALLBACK_ERROR } = options;

  const [state, setState] = useState<{
    status: DialogLoadStatus;
    data: T | null;
    error: string | null;
  }>(() => ({
    status: enabled ? "loading" : "idle",
    data: null,
    error: null,
  }));
  const [attempt, setAttempt] = useState(0);
  const [prevEnabled, setPrevEnabled] = useState(enabled);
  const [prevLoad, setPrevLoad] = useState(() => load);

  if (prevLoad !== load) {
    setPrevLoad(() => load);
    setPrevEnabled(enabled);
    setState({
      status: enabled ? "loading" : "idle",
      data: null,
      error: null,
    });
  } else if (prevEnabled !== enabled) {
    setPrevEnabled(enabled);
    if (!enabled && state.status !== "ready") {
      setState({ status: "idle", data: null, error: null });
    } else if (enabled && state.status !== "ready") {
      setState({ status: "loading", data: null, error: null });
    }
  }

  useEffect(() => {
    if (!enabled || state.status !== "loading") return;

    let cancelled = false;
    let request: Promise<T | ActionError>;
    try {
      request = load();
    } catch (err) {
      request = Promise.reject(err);
    }

    void request
      .then((result) => {
        if (cancelled) return;
        if (isActionError(result)) {
          setState({
            status: "error",
            data: null,
            error: result.error.trim() || fallbackError,
          });
          return;
        }
        setState({ status: "ready", data: result, error: null });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setState({
          status: "error",
          data: null,
          error: extractErrorMessage(err, fallbackError),
        });
      });

    return () => {
      cancelled = true;
    };
  }, [enabled, load, attempt, state.status, fallbackError]);

  const retry = useCallback(() => {
    if (!enabled) return;
    setState({ status: "loading", data: null, error: null });
    setAttempt((n) => n + 1);
  }, [enabled]);

  return {
    status: state.status,
    data: state.data,
    error: state.error,
    retry,
  };
}
