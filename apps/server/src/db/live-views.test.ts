import { getTableName, is } from "drizzle-orm";
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";
import { describe, expect, it } from "bun:test";
import { withMigratedDatabase } from "../test/database.js";
import { db } from "./index.js";
import { assertLiveViews, LIVE_SCHEMA, LIVE_VIEWS } from "./live-views.js";
import { tables } from "./tables.js";

/**
 * The tables that name a track, a collection, a note or a version and still
 * have no view, each with why nothing of a trashed item shows through it.
 */
const NO_VIEW_NEEDED: Record<string, string> = {
  trash: "says what is in the trash",
  sessions: "a track lets go of its sessions as it goes in",
  retired_track_versions: "version numbers already used, read for a live track",
  track_audio_features: "read by version, after the version itself",
  track_audio_diffs: "read by pair, after both versions themselves",
};

const TRASHED = ["tracks", "collections", "notes", "track_audios"];

const every = (Object.values(tables) as unknown[]).filter(
  (value): value is PgTable => is(value, PgTable)
);

/** Whether a table names something that can be trashed: by a foreign key, or by a type and an id. */
function namesTrashable(table: PgTable): boolean {
  const { columns, foreignKeys } = getTableConfig(table);
  const names = columns.map((column) => column.name);
  return (
    foreignKeys.some((key) =>
      TRASHED.includes(getTableName(key.reference().foreignTable))
    ) ||
    (names.includes("entity_type") && names.includes("entity_id")) ||
    (names.includes("target_type") && names.includes("target_id"))
  );
}

describe("the live views", () => {
  it("cover every table that names something the trash can hold", () => {
    const naming = every.filter(namesTrashable).map(getTableName);
    expect(naming.length).toBeGreaterThan(TRASHED.length);
    const unaccounted = naming.filter(
      (name) => !LIVE_VIEWS.includes(name) && !(name in NO_VIEW_NEEDED)
    );
    expect(unaccounted).toEqual([]);
    expect(
      Object.keys(NO_VIEW_NEEDED).filter((name) => LIVE_VIEWS.includes(name))
    ).toEqual([]);
  });

  it("show every column of their tables and take writes", async () => {
    const { rows } = await db.$client.query<{
      name: string;
      missing: string[] | null;
      writable: boolean;
    }>(
      `select v.table_name as name,
              v.is_updatable = 'YES' and v.is_insertable_into = 'YES' as writable,
              (select array_agg(c.column_name::text)
                 from information_schema.columns c
                where c.table_schema = 'public' and c.table_name = v.table_name
                  and not exists (
                    select 1 from information_schema.columns l
                     where l.table_schema = v.table_schema
                       and l.table_name = v.table_name
                       and l.column_name = c.column_name)) as missing
         from information_schema.views v
        where v.table_schema = $1`,
      [LIVE_SCHEMA]
    );
    expect(rows.map((row) => row.name).sort()).toEqual([...LIVE_VIEWS].sort());
    for (const { name, missing, writable } of rows) {
      expect(missing, name).toBeNull();
      expect(writable, name).toBe(true);
    }
  });

  it("are asked for before the server starts", async () => {
    await withMigratedDatabase(async ({ $client: pool }) => {
      await assertLiveViews(pool);
      await pool.query(
        `comment on schema ${LIVE_SCHEMA} is 'of another build'`
      );
      await expect(assertLiveViews(pool)).rejects.toThrow("bun run migrate");
      await pool.query(`drop schema ${LIVE_SCHEMA} cascade`);
      await expect(assertLiveViews(pool)).rejects.toThrow("bun run migrate");
    });
  });

  it("are missed on a connection that lost the search path", async () => {
    const client = await db.$client.connect();
    try {
      await client.query("set search_path to public");
      await expect(assertLiveViews(client)).rejects.toThrow("pooler");
    } finally {
      await client.query("reset search_path");
      client.release();
    }
  });
});
