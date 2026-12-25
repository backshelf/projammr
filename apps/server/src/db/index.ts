import "dotenv/config";
import { drizzle } from "drizzle-orm/node-postgres";
import { includeTrash, LIVE_SEARCH_PATH } from "./live-views.js";
import { relations } from "./relations.js";

/**
 * What every session of the app starts with.
 *
 * The `timestamp` columns hold UTC with no zone, and `now()` lands in one as
 * the session's local time, so every session is UTC whatever zone the server
 * or its operating system is set to.
 *
 * Each foreign-key check is planned for the table as it stands. Postgres
 * caches a check's plan per connection, and one cached while the referenced
 * table was a page or two is a sequential scan it keeps running after a push
 * has grown the table by thousands of rows, until autovacuum next analyses it:
 * linking a commit's 33,000 objects then scans `objects` once per link. A
 * fresh plan costs microseconds a check.
 *
 * And every query reads through the views that leave out what is in the trash;
 * see `live-views.ts`.
 */
export const SESSION_OPTIONS = `-c TimeZone=UTC -c plan_cache_mode=force_custom_plan ${LIVE_SEARCH_PATH}`;

/**
 * The pool is configured rather than left on `pg`'s defaults: without a
 * `statement_timeout` a single pathological query holds its connection for as
 * long as the database will run it, and with the default `max` of 10 the API
 * saturates well before the database does.
 */
export const db = drizzle({
  connection: {
    connectionString: process.env.DATABASE_URL,
    max: Number(process.env.DB_POOL_MAX ?? 20),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    statement_timeout: 30_000,
    options: SESSION_OPTIONS,
  },
  relations,
});

/** The client a `db.transaction` callback receives. */
export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * A transaction that sees what is in the trash as well as what is live, for
 * the work that must not mistake a trashed row for a missing one.
 */
export function withTrash<T>(
  run: (tx: Tx) => Promise<T>,
  database: Pick<typeof db, "transaction"> = db
): Promise<T> {
  return database.transaction(async (tx) => {
    await includeTrash(tx);
    return run(tx);
  });
}
