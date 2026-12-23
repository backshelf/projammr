"use client";

import { isActionError } from "@workspace/api/lib/action-result";
import { startTransition } from "react";

declare const MUTATION: unique symbol;

/**
 * `route` refreshes this route's server components immediately. `status-rollup`
 * notifies scoped status-rollup listeners immediately and coalesces a debounced
 * background transition refresh for server-rendered rollups. Any other key
 * names a list held in client state.
 */
export type InvalidationKey =
  | "route"
  | "status-rollup"
  | "collection-tracks"
  | "machines"
  | "track-sessions";
type StoreKey = Exclude<InvalidationKey, "route">;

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
let pendingRollupTimer: ReturnType<typeof setTimeout> | null = null;

const cancelPendingRollupRefresh = () => {
  if (pendingRollupTimer !== null) {
    clearTimeout(pendingRollupTimer);
    pendingRollupTimer = null;
  }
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

/** The part of a router `applyMutation` needs to refresh the route. */
export type MutationRouter = { refresh: () => void };

export type ApplyMutationOptions = {
  /** Override the debounce window for `status-rollup` background refreshes. */
  rollupDebounceMs?: number;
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
  const debounceMs = options?.rollupDebounceMs ?? STATUS_ROLLUP_DEBOUNCE_MS;
  for (const key of mutation.invalidates) {
    if (key === "route") {
      cancelPendingRollupRefresh();
      router.refresh();
    } else if (key === "status-rollup") {
      listeners.get(key)?.forEach((listener) => listener());
      if (!refreshesRoute) {
        cancelPendingRollupRefresh();
        pendingRollupTimer = setTimeout(() => {
          pendingRollupTimer = null;
          startTransition(() => {
            router.refresh();
          });
        }, debounceMs);
      }
    } else {
      listeners.get(key)?.forEach((listener) => listener());
    }
  }
  return result;
};
