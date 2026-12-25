import {
  chmodSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, describe, expect, it } from "bun:test";
import { stubEnv, unstubAllEnvs } from "@workspace/test/env";
import { Pool } from "pg";
import { redirectLogs } from "../lib/log.js";
import { migrateUpTo, withThrowawayDatabase } from "../test/database.js";
import {
  applyMigrations,
  MIGRATIONS_FOLDER,
  pruneBackups,
} from "./migrator.js";

const FOLDER_COUNT = readdirSync(MIGRATIONS_FOLDER, {
  withFileTypes: true,
}).filter((entry) => entry.isDirectory()).length;

const appliedMigrationNames = async (pool: Pool): Promise<string[]> => {
  const { rows } = await pool
    .query<{ name: string }>("select name from drizzle.__drizzle_migrations")
    .catch(() => ({ rows: [] as { name: string }[] }));
  return rows.map((row) => row.name);
};

/**
 * A `pg_dump` stand-in on `PATH`, so the dump-path tests never depend on the
 * real binary. It always marks that it ran, and `behaviour` decides what a
 * genuine `pg_dump` would additionally do: write the `--file` target and
 * exit 0, or exit non-zero without writing anything.
 *
 * It also records the arguments and the connection environment it was handed,
 * so a test can assert where the credentials travelled.
 */
function stubPgDump(behaviour: "succeeds" | "fails" | "partial-fail"): {
  marker: string;
  argv: string;
  environment: string;
} {
  const dir = mkdtempSync(join(tmpdir(), "pg-dump-stub-"));
  const marker = join(dir, "called");
  const argv = join(dir, "argv");
  const environment = join(dir, "environment");
  if (process.platform === "win32") {
    const helper = join(dir, "pg_dump.mjs");
    writeFileSync(
      helper,
      `import { writeFileSync } from "node:fs";\n` +
        `const args = process.argv.slice(2);\n` +
        `writeFileSync(${JSON.stringify(marker)}, "");\n` +
        `writeFileSync(${JSON.stringify(argv)}, args.join("\\n") + "\\n");\n` +
        `writeFileSync(${JSON.stringify(environment)}, ` +
        `\`PGDATABASE=\${process.env.PGDATABASE ?? ""}\\nPGUSER=\${process.env.PGUSER ?? ""}\\nPGPASSWORD_SET=\${process.env.PGPASSWORD ? "yes" : ""}\\nPGSSLMODE=\${process.env.PGSSLMODE ?? ""}\\nPGSERVICE=\${process.env.PGSERVICE ?? ""}\\n\`);\n` +
        (behaviour === "succeeds"
          ? `const idx = args.indexOf("--file");\nif (idx !== -1 && args[idx + 1]) writeFileSync(args[idx + 1], "fake\\n");\nprocess.exit(0);\n`
          : behaviour === "partial-fail"
            ? `const idx = args.indexOf("--file");\nif (idx !== -1 && args[idx + 1]) writeFileSync(args[idx + 1], "partial\\n");\nprocess.stderr.write("pg_dump: truncated\\n");\nprocess.exit(1);\n`
            : `process.stderr.write("pg_dump: boom\\n");\nprocess.exit(1);\n`)
    );
    const cmd = join(dir, "pg_dump.cmd");
    writeFileSync(cmd, `@echo off\r\n"${process.execPath}" "${helper}" %*\r\n`);
  } else {
    const body =
      behaviour === "succeeds"
        ? `while [ "$#" -gt 0 ]; do case "$1" in --file) FILE="$2"; shift 2;; *) shift;; esac; done\n[ -n "$FILE" ] && echo fake > "$FILE"\nexit 0`
        : behaviour === "partial-fail"
          ? `while [ "$#" -gt 0 ]; do case "$1" in --file) FILE="$2"; shift 2;; *) shift;; esac; done\n[ -n "$FILE" ] && echo partial > "$FILE"\necho "pg_dump: truncated" 1>&2\nexit 1`
          : `echo "pg_dump: boom" 1>&2\nexit 1`;
    const script = join(dir, "pg_dump");
    writeFileSync(
      script,
      `#!/bin/sh\ntouch "${marker}"\n` +
        `printf '%s\\n' "$@" > "${argv}"\n` +
        `printf 'PGDATABASE=%s\\nPGUSER=%s\\nPGPASSWORD_SET=%s\\nPGSSLMODE=%s\\nPGSERVICE=%s\\n' ` +
        `"$PGDATABASE" "$PGUSER" "\${PGPASSWORD:+yes}" "$PGSSLMODE" "$PGSERVICE" > "${environment}"\n` +
        `${body}\n`
    );
    chmodSync(script, 0o755);
  }
  stubEnv("PATH", `${dir}${delimiter}${process.env.PATH ?? ""}`);
  return { marker, argv, environment };
}

/** `PATH` with nowhere `pg_dump` could live — the "not installed" case. */
function stubMissingPgDump(): void {
  const dir = mkdtempSync(join(tmpdir(), "no-pg-dump-"));
  stubEnv("PATH", dir);
}

afterEach(() => {
  unstubAllEnvs();
});

describe("applyMigrations", () => {
  it("two concurrent runs apply every migration exactly once", async () => {
    await withThrowawayDatabase(async (pool) => {
      stubEnv("MIGRATE_BACKUP", "0");
      await Promise.all([applyMigrations(pool), applyMigrations(pool)]);

      const names = await appliedMigrationNames(pool);
      expect(names).toHaveLength(FOLDER_COUNT);
      expect(new Set(names).size).toBe(FOLDER_COUNT);
    }, "migrator_test");
  }, 30_000);

  it("passes the connection in the environment, never in pg_dump's argv", async () => {
    await withThrowawayDatabase(async (pool) => {
      const stub = stubPgDump("succeeds");

      await applyMigrations(pool);

      // `argv` is world-readable through the process table for as long as the
      // dump runs (`ps`, /proc/<pid>/cmdline), and DATABASE_URL carries the
      // password. A child's environment is readable only by its own user.
      const argv = readFileSync(stub.argv, "utf8");
      expect(argv).not.toContain("://");
      expect(argv).not.toContain("@");

      const environment = readFileSync(stub.environment, "utf8");
      expect(environment).toContain("PGPASSWORD_SET=yes");
      expect(environment).toMatch(/PGDATABASE=\S+/);
    }, "migrator_test");
  }, 30_000);

  it("aborts the migration when the pre-migrate dump fails", async () => {
    await withThrowawayDatabase(async (pool) => {
      const { marker } = stubPgDump("fails");

      await expect(applyMigrations(pool)).rejects.toThrow(/pg_dump/);

      await expect(Bun.file(marker).exists()).resolves.toBe(true);
      // Nothing was ever applied: the dump ran and failed before drizzle's
      // own migrate() — which creates the bookkeeping table — ever runs.
      const { rows } = await pool.query(
        "select to_regclass('drizzle.__drizzle_migrations') as reg"
      );
      expect(rows[0]?.reg).toBeNull();
    }, "migrator_test");
  }, 30_000);

  it("does not dump when nothing is pending", async () => {
    await withThrowawayDatabase(async (pool) => {
      stubEnv("MIGRATE_BACKUP", "0");
      await applyMigrations(pool);

      const { marker } = stubPgDump("succeeds");
      await applyMigrations(pool);

      await expect(Bun.file(marker).exists()).resolves.toBe(false);
    }, "migrator_test");
  }, 30_000);

  it("warns and proceeds when pg_dump is not on PATH", async () => {
    await withThrowawayDatabase(async (pool) => {
      stubMissingPgDump();
      const lines: string[] = [];
      const restore = redirectLogs((line) => lines.push(line));

      try {
        await applyMigrations(pool);
      } finally {
        restore();
      }

      const warning = lines.find((line) => /pg_dump/.test(line));
      expect(warning).toContain("No backup was taken");
      expect(warning).toContain("install the PostgreSQL client tools");
      const names = await appliedMigrationNames(pool);
      expect(names).toHaveLength(FOLDER_COUNT);
    }, "migrator_test");
  }, 30_000);

  it("migrates in UTC on a server set to another zone, and puts the zone back", async () => {
    await withThrowawayDatabase(async (admin) => {
      stubEnv("MIGRATE_BACKUP", "0");
      await migrateUpTo(admin, "20260926213759_settings-fold-in");
      await admin.query(
        `insert into users (id, name, email, prefs) values
           ('u', 'u', 'u@example.com', '{"prefixes": {"rhyme": "/"}}')`
      );
      const { rows } = await admin.query<{ name: string }>(
        "select current_database() as name"
      );
      await admin.query(
        `alter database ${rows[0]!.name} set timezone to 'Australia/Sydney'`
      );

      // One connection, so the zone read afterwards is the migrating session's.
      const pool = new Pool({
        connectionString: admin.options.connectionString,
        max: 1,
      });
      try {
        await applyMigrations(pool);

        // The fold-in stamps its row with the migration's `now()`: Sydney's
        // clock would put it hours ahead of this one.
        const { rows: written } = await pool.query<{ ahead: boolean }>(
          `select updated_at > now() at time zone 'UTC' as ahead
             from user_settings where user_id = 'u'`
        );
        expect(written).toEqual([{ ahead: false }]);
        const { rows: zone } = await pool.query("show timezone");
        expect(zone).toEqual([{ TimeZone: "Australia/Sydney" }]);
      } finally {
        await pool.end();
      }
    }, "migrator_test");
  }, 30_000);

  it("disables statement_timeout during migrate and restores it afterward", async () => {
    await withThrowawayDatabase(async (pool) => {
      stubEnv("MIGRATE_BACKUP", "0");
      const timedPool = new Pool({
        ...pool.options,
        statement_timeout: 5_000,
      });
      const statements: string[] = [];
      const originalConnect = timedPool.connect.bind(timedPool);
      timedPool.connect = (async () => {
        const client = await originalConnect();
        const originalQuery = client.query.bind(client) as (
          ...args: unknown[]
        ) => unknown;
        client.query = ((...args: unknown[]) => {
          const text =
            typeof args[0] === "string"
              ? args[0]
              : (args[0] as { text?: string } | undefined)?.text;
          if (typeof text === "string") statements.push(text);
          return originalQuery(...args);
        }) as typeof client.query;
        return client;
      }) as typeof timedPool.connect;

      try {
        await applyMigrations(timedPool);

        const disableIndex = statements.indexOf("set statement_timeout = 0");
        const lockIndex = statements.findIndex((s) =>
          s.includes("pg_advisory_lock")
        );
        const resetIndex = statements.indexOf("reset statement_timeout");
        expect(disableIndex).toBeGreaterThanOrEqual(0);
        expect(lockIndex).toBeGreaterThan(disableIndex);
        expect(resetIndex).toBeGreaterThan(lockIndex);

        // Restore connect before Pool.prototype.query, which passes a callback to connect().
        timedPool.connect = originalConnect;
        const { rows } = await timedPool.query<{ statement_timeout: string }>(
          "show statement_timeout"
        );
        expect(rows[0]?.statement_timeout).toBe("5s");
      } finally {
        timedPool.connect = originalConnect;
        await timedPool.end();
      }
    }, "migrator_test");
  }, 30_000);

  it("strips ambient PG* env vars and unlinks partial .tmp dumps on pg_dump failure", async () => {
    await withThrowawayDatabase(async (pool) => {
      // Warm one pool connection before stubbing PGSSLMODE so node-postgres's
      // own pool connect doesn't inherit the test's ambient PGSSLMODE, and
      // restore env before withThrowawayDatabase tears down with adminPool.
      const warm = await pool.connect();
      warm.release();
      stubEnv("PGSERVICE", "leaked-ambient-service");
      stubEnv("PGSSLMODE", "verify-full");
      const stub = stubPgDump("partial-fail");

      try {
        await expect(applyMigrations(pool)).rejects.toThrow(/pg_dump/);

        const environment = readFileSync(stub.environment, "utf8");
        expect(environment).toContain("PGSERVICE=\n");
        expect(environment).toContain("PGSSLMODE=\n");

        // The --file passed to pg_dump was a .tmp path and must have been unlinked.
        const argvLines = readFileSync(stub.argv, "utf8").trim().split(/\r?\n/);
        const fileArg = argvLines[argvLines.indexOf("--file") + 1]!;
        expect(fileArg.endsWith(".dump.tmp")).toBe(true);
        await expect(Bun.file(fileArg).exists()).resolves.toBe(false);
        await expect(
          Bun.file(fileArg.replace(/\.tmp$/, "")).exists()
        ).resolves.toBe(false);
      } finally {
        unstubAllEnvs();
      }
    }, "migrator_test");
  }, 30_000);

  it("holds MIGRATION_LOCK during afterMigrate so concurrent callers serialise", async () => {
    await withThrowawayDatabase(async (pool) => {
      stubEnv("MIGRATE_BACKUP", "0");
      const lockHeldDuringCallback: boolean[] = [];
      let active = 0;
      let maxActive = 0;

      const afterMigrate = async () => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        // Probe on another session: must return false while MIGRATION_LOCK is held.
        const probe = await pool.connect();
        try {
          const { rows } = await probe.query<{ acquired: boolean }>(
            "select pg_try_advisory_lock($1) as acquired",
            [0x4d494752]
          );
          lockHeldDuringCallback.push(rows[0]?.acquired === false);
          if (rows[0]?.acquired) {
            await probe.query("select pg_advisory_unlock($1)", [0x4d494752]);
          }
        } finally {
          probe.release();
        }
        active -= 1;
      };

      await Promise.all([
        applyMigrations(pool, { afterMigrate }),
        applyMigrations(pool, { afterMigrate }),
      ]);

      expect(lockHeldDuringCallback).toEqual([true, true]);
      expect(maxActive).toBe(1);
    }, "migrator_test");
  }, 30_000);
});

describe("pruneBackups", () => {
  it("keeps only the newest five dumps, oldest first out", async () => {
    const dir = mkdtempSync(join(tmpdir(), "backups-"));
    const names = Array.from({ length: 7 }, (_, i) => `pre-tag-${i}.dump`);
    for (const [i, name] of names.entries()) {
      writeFileSync(join(dir, name), "fake");
      utimesSync(join(dir, name), new Date(i * 1000), new Date(i * 1000));
    }
    // A file the naming convention would not touch, to prove it is ignored.
    writeFileSync(join(dir, "not-a-backup.txt"), "leave me alone");

    await pruneBackups(dir);

    const remaining = readdirSync(dir).sort();
    expect(remaining).toEqual([
      "not-a-backup.txt",
      "pre-tag-2.dump",
      "pre-tag-3.dump",
      "pre-tag-4.dump",
      "pre-tag-5.dump",
      "pre-tag-6.dump",
    ]);
  });

  it("leaves five or fewer dumps untouched", async () => {
    const dir = mkdtempSync(join(tmpdir(), "backups-"));
    writeFileSync(join(dir, "pre-tag-0.dump"), "fake");

    await pruneBackups(dir);

    expect(readdirSync(dir)).toEqual(["pre-tag-0.dump"]);
  });
});
