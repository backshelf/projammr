import { describe, expect, it } from "bun:test";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import type { Pool } from "pg";
import { migrateUpTo, withThrowawayDatabase } from "../test/database.js";
import { MIGRATIONS_FOLDER } from "./migrator.js";

/**
 * The migration that gives every project its own copies of the three shared
 * statuses. Run here on a database of its own, migrated to just before it,
 * given rows that use the shared ones, then migrated the rest of the way.
 */
const BACKFILL = "20261225073214_project-statuses-backfill";

async function insert(
  pool: Pool,
  sql: string,
  values: unknown[]
): Promise<number> {
  const { rows } = await pool.query<{ id: number }>(
    `insert into ${sql} returning id`,
    values
  );
  return rows[0]!.id;
}

describe("the project-statuses-backfill migration", () => {
  it("moves everything a project had at a shared status onto its own copy", async () => {
    await withThrowawayDatabase(async (pool) => {
      await migrateUpTo(pool, BACKFILL);
      const { rows: shared } = await pool.query<{ id: number; name: string }>(
        "select id, name from statuses where project_id is null"
      );
      const sharedId = (name: string) =>
        shared.find((status) => status.name === name)!.id;

      const project = await insert(pool, "projects (name) values ($1)", ["A"]);
      const priority = await insert(
        pool,
        "priority_levels (project_id, name, colour, rank, is_default) values ($1, 'None', '#000000', 0, true)",
        [project]
      );
      const idea = await insert(
        pool,
        "statuses (project_id, name, percentage) values ($1, 'Idea', 0)",
        [project]
      );
      const ownComplete = await insert(
        pool,
        "statuses (project_id, name, percentage) values ($1, 'Complete', 95)",
        [project]
      );
      const mkTrack = (statusId: number) =>
        insert(
          pool,
          "tracks (project_id, title, artists, priority_id, status_id) values ($1, 'T', '[]', $2, $3)",
          [project, priority, statusId]
        );
      const progressing = await mkTrack(sharedId("In Progress"));
      const complete = await mkTrack(sharedId("Complete"));
      const own = await mkTrack(idea);
      await pool.query(
        "insert into project_settings (project_id, key, value) values ($1, 'project-defaults.trackStatusId', $2)",
        [project, JSON.stringify(sharedId("In Progress"))]
      );
      await pool.query(
        "insert into users (id, name, email, email_verified) values ('u1', 'U', 'u@example.test', true)"
      );
      const view = await insert(
        pool,
        "saved_views (project_id, owner_id, name, kind, config) values ($1, 'u1', 'V', 'track', $2)",
        [
          project,
          JSON.stringify({
            query: `sort=title.asc&status=${sharedId("In Progress")}&q=1`,
          }),
        ]
      );
      const change = await insert(
        pool,
        "activity (project_id, entity_type, entity_id, action, changes) values ($1, 'track', $2, 'updated', $3)",
        [
          project,
          progressing,
          JSON.stringify({
            statusId: { from: null, to: sharedId("In Progress") },
          }),
        ]
      );

      await migrate(drizzle({ client: pool }), {
        migrationsFolder: MIGRATIONS_FOLDER,
      });

      const { rows: list } = await pool.query<{
        id: number;
        name: string;
        colour_hex: string;
      }>(
        "select id, name, colour_hex from statuses where project_id = $1 order by rank",
        [project]
      );
      expect(list.map((status) => status.name)).toEqual([
        "To Do",
        "Idea",
        "In Progress",
        "Complete",
      ]);
      const inProgress = list[2]!.id;
      expect(list[3]!.id).toBe(ownComplete);

      const { rows: tracks } = await pool.query<{ status_id: number }>(
        "select status_id from tracks where id = any($1) order by id",
        [[progressing, complete, own]]
      );
      expect(tracks.map((track) => track.status_id)).toEqual([
        inProgress,
        ownComplete,
        idea,
      ]);

      const only = async (sql: string, id: number) =>
        (await pool.query<{ value: unknown }>(sql, [id])).rows[0]!.value;
      expect(
        await only(
          "select value from project_settings where project_id = $1",
          project
        )
      ).toBe(inProgress);
      expect(
        await only(
          "select config->>'query' as value from saved_views where id = $1",
          view
        )
      ).toBe(`sort=title.asc&status=${inProgress}&q=1`);
      expect(
        await only(
          "select changes->'statusId' as value from activity where id = $1",
          change
        )
      ).toEqual({ from: null, to: inProgress });
    });
  });
});
