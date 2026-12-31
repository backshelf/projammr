import { getTableName, type SQL, sql } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import type { Pool, PoolClient } from "pg";
import type { Tx } from "./index.js";
import { trash } from "./schema/trash.js";

/**
 * The one place that decides what the trash hides.
 *
 * Trashed rows stay in their tables, so ids, foreign keys, version numbers and
 * files all survive a restore. What the app reads instead are views of the
 * same names in the `live` schema, each its table less what is in the trash.
 * `live` comes first on the search path of every connection the app opens
 * (`db/index.ts`), so a query that says `tracks` — through the builder, a
 * relation or raw SQL, in a read or a write — gets the view without knowing
 * there is one. Postgres writes through a view this simple, foreign keys and
 * cascades work on the tables beneath, and a table with nothing to hide has no
 * view and is reached as ever.
 *
 * Work that has to see everything (deleting for good, a project's deletion,
 * file collection, key rotation, a vocabulary's own upkeep) says so:
 * `withTrash` (`db/index.ts`) for a transaction, {@link everyRowOf} for one
 * table of a raw statement.
 */
export const LIVE_SCHEMA = "live";

/** Where the tables themselves are. */
const TABLE_SCHEMA = "public";

/** The connection option that puts the views in front of the tables. */
export const LIVE_SEARCH_PATH = `-c search_path=${LIVE_SCHEMA},${TABLE_SCHEMA}`;

const TRASH = `${TABLE_SCHEMA}.${getTableName(trash)}`;

/** The row is, or belongs to, the trashed item `column` names. */
const trashedThrough = (
  entry: "track_id" | "collection_id" | "note_id",
  column: string
) => `exists (select 1 from ${TRASH} t where t.${entry} = r.${column})`;

/** The polymorphic pair names a trashed track or collection, or a version of a trashed track. */
const trashedTarget = (type: string, id: string) =>
  `(r.${type}::text = 'track' and ${trashedThrough("track_id", id)})` +
  ` or (r.${type}::text = 'collection' and ${trashedThrough("collection_id", id)})` +
  ` or (r.${type}::text = 'track_audio' and exists (select 1 from ${TABLE_SCHEMA}.track_audios v join ${TRASH} t on t.track_id = v.track_id where v.id = r.${id}))`;

/** What can hold a file, and which trashed item takes the holder with it. */
const ASSET_HOLDERS = [
  { table: "track_audios", owner: "track_id" },
  { table: "track_attachments", owner: "track_id" },
  { table: "collection_attachments", owner: "collection_id" },
  { table: "session_attachments", owner: null },
  { table: "project_attachments", owner: null },
] as const;

const holders = (trashed: boolean) =>
  ASSET_HOLDERS.flatMap(({ table, owner }) => {
    const held = `select 1 from ${TABLE_SCHEMA}.${table} h`;
    if (owner === null) {
      return trashed ? [] : [`exists (${held} where h.asset_id = r.id)`];
    }
    const entry = `select 1 from ${TRASH} t where t.${owner} = h.${owner}`;
    return [
      `exists (${held} where h.asset_id = r.id and ${trashed ? "" : "not "}exists (${entry}))`,
    ];
  }).join(" or ");

/**
 * Every table whose rows can be out of sight, and when a row `r` of it is. A
 * table that references a track, a collection, a note or a version belongs
 * here, or in the exemptions `live-views.test.ts` keeps with their reasons.
 */
const HIDDEN_WHEN: Record<string, string> = {
  tracks: trashedThrough("track_id", "id"),
  collections: trashedThrough("collection_id", "id"),
  notes: trashedThrough("note_id", "id"),
  note_versions: trashedThrough("note_id", "note_id"),

  track_audios: trashedThrough("track_id", "track_id"),
  track_attachments: trashedThrough("track_id", "track_id"),
  collection_attachments: trashedThrough("collection_id", "collection_id"),
  collection_tracks: `${trashedThrough("collection_id", "collection_id")} or ${trashedThrough("track_id", "track_id")}`,
  track_relations: `${trashedThrough("track_id", "from_track_id")} or ${trashedThrough("track_id", "to_track_id")}`,
  custom_field_values: `${trashedThrough("track_id", "track_id")} or ${trashedThrough("collection_id", "collection_id")}`,
  pins: `${trashedThrough("track_id", "track_id")} or ${trashedThrough("collection_id", "collection_id")}`,

  comments: trashedTarget("target_type", "target_id"),
  entity_labels: trashedTarget("entity_type", "entity_id"),
  sharelinks: trashedTarget("entity_type", "entity_id"),
  sharelink_snapshot_track_audios: `exists (select 1 from ${TABLE_SCHEMA}.track_audios v join ${TRASH} t on t.track_id = v.track_id where v.id = r.track_audio_id)`,

  // The trail itself stays, as it does for something deleted for good; only
  // the rows that quote a hidden comment go with the comment.
  activity: `r.comment_id is not null and not exists (select 1 from ${LIVE_SCHEMA}.comments c where c.id = r.comment_id)`,

  // A file goes out of sight with the last live thing holding it. One nothing
  // holds, or that something live still does, stays in the project's files.
  assets: `(${holders(true)}) and not (${holders(false)})`,
};

/** @public The tables the live schema has a view of, for the test that keeps the list whole. */
export const LIVE_VIEWS = Object.keys(HIDDEN_WHEN);

const createViews = [
  `create schema ${LIVE_SCHEMA}`,
  ...Object.entries(HIDDEN_WHEN).map(
    ([table, hidden]) =>
      `create view ${LIVE_SCHEMA}.${table} as select r.* from ${TABLE_SCHEMA}.${table} r where not (${hidden})`
  ),
];

/** Which definitions the schema was built from, kept as its comment. */
const FINGERPRINT = Bun.hash(createViews.join(";")).toString(16);

const quoted = (value: string) => `'${value.replaceAll("'", "''")}'`;

type Queryable = Pick<Pool | PoolClient, "query">;

async function builtFingerprint(client: Queryable): Promise<string | null> {
  const { rows } = await client.query<{ built: string | null }>(
    `select obj_description(to_regnamespace(${quoted(LIVE_SCHEMA)}), 'pg_namespace') as built`
  );
  return rows[0]?.built ?? null;
}

/** Takes the views out of the way of a migration, which may alter or drop any column they show. */
export async function dropLiveViews(client: Queryable): Promise<void> {
  await client.query(`drop schema if exists ${LIVE_SCHEMA} cascade`);
}

/**
 * Builds the views when they are missing or out of date. They are derived from
 * the tables as they stand, so they are no migration's business: the migrator
 * drops them, migrates and calls this. All or nothing, so a database never has
 * some of them.
 */
export async function buildLiveViews(client: PoolClient): Promise<void> {
  if ((await builtFingerprint(client)) === FINGERPRINT) return;
  await client.query("begin");
  try {
    await dropLiveViews(client);
    for (const statement of createViews) await client.query(statement);
    await client.query(
      `comment on schema ${LIVE_SCHEMA} is ${quoted(FINGERPRINT)}`
    );
    await client.query("commit");
  } catch (error) {
    await client.query("rollback");
    throw error;
  }
}

/**
 * Refuses a start that would show the trash: without the views, or on a
 * connection that lost the search path to a pooler, every query would quietly
 * reach the tables.
 */
export async function assertLiveViews(client: Queryable): Promise<void> {
  if ((await builtFingerprint(client)) !== FINGERPRINT) {
    throw new Error(
      "The database's live views are missing or out of date. Run the migrations (`bun run migrate`) before starting the API."
    );
  }
  const { rows } = await client.query<{ schema: string }>(
    "select relnamespace::regnamespace::text as schema from pg_class where oid = 'tracks'::regclass"
  );
  if (rows[0]?.schema !== LIVE_SCHEMA) {
    throw new Error(
      `The database connection ignores its search_path, so deleted items would show. A pooler in front of Postgres must pass the \`options\` startup parameter through.`
    );
  }
}

/**
 * Makes the rest of a transaction see the trash as well: every table instead
 * of its view. It ends with the transaction.
 */
export async function includeTrash(tx: Tx): Promise<void> {
  await tx.execute(sql.raw(`set local search_path to ${TABLE_SCHEMA}`));
}

/** `table` itself in a raw statement, trashed rows and all. */
export const everyRowOf = (table: PgTable): SQL =>
  sql.raw(`${TABLE_SCHEMA}.${getTableName(table)}`);
