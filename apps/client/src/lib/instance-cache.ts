import { isActionError } from "@workspace/api/lib/action-result";
import type { ActionError, Instance } from "@workspace/api/api";

const INSTANCE_TTL_MS = 15_000;

let instanceEntry: { expiresAt: number; data: Instance } | null = null;
let instanceInFlight: Promise<Instance | ActionError> | null = null;
let instanceGeneration = 0;

/**
 * Drops the process-wide cached instance snapshot and increments the
 * generation counter so any in-flight read started before a settings/branding
 * write cannot repopulate stale data.
 */
export function invalidateCachedInstance(): void {
  instanceGeneration += 1;
  instanceEntry = null;
  instanceInFlight = null;
}

/**
 * Reads `Instance` through a short process-wide TTL cache with in-flight
 * deduplication and generation-fenced invalidation.
 */
export function readCachedInstance(
  fetcher: () => Promise<Instance | ActionError>,
  { now = Date.now }: { now?: () => number } = {}
): Promise<Instance | ActionError> {
  if (instanceEntry && instanceEntry.expiresAt > now()) {
    return Promise.resolve(instanceEntry.data);
  }
  if (instanceInFlight) return instanceInFlight;

  const gen = instanceGeneration;
  const pending = fetcher()
    .then((result) => {
      if (!isActionError(result) && instanceGeneration === gen) {
        instanceEntry = {
          expiresAt: now() + INSTANCE_TTL_MS,
          data: result,
        };
      }
      return result;
    })
    .finally(() => {
      if (instanceInFlight === pending) instanceInFlight = null;
    });
  instanceInFlight = pending;
  return pending;
}
