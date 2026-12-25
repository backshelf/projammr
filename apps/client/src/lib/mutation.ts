"use client";

import { isActionError } from "@workspace/api/lib/action-result";
import { startTransition } from "react";

declare const MUTATION: unique symbol;

/**
 * `route` refreshes this route's server components immediately. `route-coalesced`
 * coalesces a debounced background transition refresh without notifying store
 * listeners. `status-rollup` notifies scoped status-rollup listeners immediately
 * and coalesces a debounced background transition refresh for server-rendered
 * rollups. Any other key names a list held in client state.
 */
export type InvalidationKey =
  | "route"
  | "route-coalesced"
  | "status-rollup"
  | "collection-tracks"
  | "feedback"
  | "machines"
  | "notes"
  | "track-sessions";
type StoreKey = Exclude<InvalidationKey, "route" | "route-coalesced">;

/** A mutation that has not run. Only `applyMutation` unwraps it, and it always applies `invalidates`. */
export type Mutation<T> = {
  readonly [MUTATION]: true;
  run: () => Promise<T>;
  invalidates: readonly InvalidationKey[];
};

export const defineMutation = <T>(
  run: () => Promise<T>,
  invalidates: readonly InvalidationKey[]
): Mutation<T> => ({ run, invalidates }) as Mutation<T>;

const listeners = new Map<StoreKey, Set<() => void>>();

const STATUS_ROLLUP_DEBOUNCE_MS = 1500;
const ROUTE_COALESCED_DEBOUNCE_MS = 400;
let pendingBackgroundTimer: ReturnType<typeof setTimeout> | null = null;

const cancelPendingBackgroundRefresh = () => {
  if (pendingBackgroundTimer !== null) {
    clearTimeout(pendingBackgroundTimer);
    pendingBackgroundTimer = null;
  }
};

const scheduleBackgroundRefresh = (
  router: MutationRouter,
  debounceMs: number
) => {
  cancelPendingBackgroundRefresh();
  pendingBackgroundTimer = setTimeout(() => {
    pendingBackgroundTimer = null;
    startTransition(() => {
      router.refresh();
    });
  }, debounceMs);
};

/** Subscribes a client-held list to a key; returns the unsubscribe. */
export const onInvalidated = (
  key: StoreKey,
  listener: () => void
): (() => void) => {
  const set = listeners.get(key) ?? new Set();
  listeners.set(key, set);
  set.add(listener);
  return () => set.delete(listener);
};

/**
 * Tells the lists held under `key` to load again, for a write that is not a
 * `Mutation`: the note editor's autosave, which must never re-render its route.
 */
export const notifyInvalidated = (key: StoreKey): void => {
  listeners.get(key)?.forEach((listener) => listener());
};

/** The part of a router `applyMutation` needs to refresh the route. */
export type MutationRouter = { refresh: () => void };

export type ApplyMutationOptions = {
  /** Override the debounce window for `status-rollup` background refreshes. */
  rollupDebounceMs?: number;
  /** Override the debounce window for `route-coalesced` background refreshes. */
  routeDebounceMs?: number;
};

/** Runs a mutation and, only when it succeeded, invalidates what it declared. */
export const applyMutation = async <T>(
  mutation: Mutation<T>,
  router: MutationRouter,
  options?: ApplyMutationOptions
): Promise<T> => {
  const result = await mutation.run();
  if (isActionError(result)) return result;
  const refreshesRoute = mutation.invalidates.includes("route");
  const rollupDebounceMs =
    options?.rollupDebounceMs ?? STATUS_ROLLUP_DEBOUNCE_MS;
  const routeDebounceMs =
    options?.routeDebounceMs ??
    options?.rollupDebounceMs ??
    ROUTE_COALESCED_DEBOUNCE_MS;
  for (const key of mutation.invalidates) {
    if (key === "route") {
      cancelPendingBackgroundRefresh();
      router.refresh();
    } else if (key === "route-coalesced") {
      if (!refreshesRoute) {
        scheduleBackgroundRefresh(router, routeDebounceMs);
      }
    } else if (key === "status-rollup") {
      notifyInvalidated(key);
      if (!refreshesRoute) {
        scheduleBackgroundRefresh(router, rollupDebounceMs);
      }
    } else {
      notifyInvalidated(key);
    }
  }
  return result;
};
