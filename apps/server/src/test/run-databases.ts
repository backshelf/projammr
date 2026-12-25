/** Every database a test run creates starts with this and the time it began. */
export const RUN_DATABASE_PREFIX = "projammr_test_run_";

/** Longer than any run lasts, so a run still going is never cleaned up. */
const STALE_AFTER_MS = 60 * 60 * 1000;

/** Whether `name` is a database left by a run that never cleaned up after itself. */
export function isStaleRunDatabase(name: string, now: number): boolean {
  if (!name.startsWith(RUN_DATABASE_PREFIX)) return false;
  const began = /^(\d+)_[0-9a-f]{8}_\w+$/.exec(
    name.slice(RUN_DATABASE_PREFIX.length)
  )?.[1];
  return began !== undefined && now - Number(began) > STALE_AFTER_MS;
}

/** `serverUrl` with `database` in place of the database it names. */
export function databaseUrl(serverUrl: string, database: string): string {
  const url = new URL(serverUrl);
  url.pathname = `/${database}`;
  return url.href;
}
