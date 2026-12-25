import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "pg";
import {
  databaseUrl,
  isStaleRunDatabase,
  RUN_DATABASE_PREFIX,
} from "../src/test/run-databases.js";

/**
 * Runs the server suite, every file on a database and a storage directory of
 * its own that are gone when it ends, so no file sees another's rows and no
 * run sees an earlier one's.
 *
 * It migrates one database and copies it: `isolate-file.ts`, preloaded ahead
 * of each file, takes the copy that file runs on. Arguments go to `bun test`.
 *
 *   bun run test
 *   bun run test ./src/routes/notes.test.ts -t "returns 403"
 *   bun run test --changed=master
 *
 * `DATABASE_URL` names the server and a database to connect to while creating
 * the others; nothing in that database is read or written. Its role needs
 * permission to create databases.
 */

/** A run still going after this long has a leaked handle or a stalled worker. */
const TIMEOUT_MS = 300_000;
const MAX_WORKERS = 8;
/** Untracked: each machine measures its own. */
const TIMINGS = ".test-timings.json";
/** The lock-race tests hold five connections at once. */
const POOL_MAX = "8";

function killTree(proc: Bun.Subprocess): void {
  if (process.platform === "win32" && proc.pid > 0) {
    try {
      Bun.spawnSync(["taskkill", "/T", "/F", "/PID", String(proc.pid)], {
        stdio: ["ignore", "ignore", "ignore"],
      });
    } catch {
      // Fall back to direct kill below.
    }
  }
  try {
    proc.kill("SIGKILL");
  } catch {
    // Already exited.
  }
}

const serverUrl = process.env.DATABASE_URL;
if (!serverUrl) throw new Error("DATABASE_URL is not set");

const run = `${RUN_DATABASE_PREFIX}${Date.now()}_${randomUUID().slice(0, 8)}`;
const blank = `${run}_blank`;
const claimed = `${run}_claimed`;
const storage = await mkdtemp(join(tmpdir(), "projammr-test-"));
const admin = new Client({ connectionString: serverUrl });
await admin.connect();

async function runDatabases(): Promise<string[]> {
  const { rows } = await admin.query<{ datname: string }>(
    "select datname from pg_database where starts_with(datname, $1)",
    [RUN_DATABASE_PREFIX]
  );
  return rows.map((row) => row.datname);
}

async function drop(databases: string[]): Promise<void> {
  for (const database of databases) {
    await admin.query(`drop database if exists "${database}" with (force)`);
  }
}

let suite: Bun.Subprocess | undefined;

async function cleanUp(): Promise<void> {
  if (suite) killTree(suite);
  await drop((await runDatabases()).filter((name) => name.startsWith(run)));
  await admin.end();
  await rm(storage, { recursive: true, force: true });
}

for (const [signal, code] of [
  ["SIGINT", 130],
  ["SIGTERM", 143],
] as const) {
  process.once(signal, () => void cleanUp().finally(() => process.exit(code)));
}

async function runScript(script: string, database: string): Promise<void> {
  const proc = Bun.spawn([process.execPath, script], {
    stdio: ["ignore", "inherit", "inherit"],
    env: {
      ...process.env,
      DATABASE_URL: databaseUrl(serverUrl!, database),
      MIGRATE_BACKUP: "0",
    },
  });
  if ((await proc.exited) !== 0) throw new Error(`${script} failed`);
}

let exitCode: number;
let timedOut = false;
try {
  // What a run killed before its own clean-up left behind.
  await drop(
    (await runDatabases()).filter((name) =>
      isStaleRunDatabase(name, Date.now())
    )
  );
  await admin.query(`create database "${blank}"`);
  await runScript("src/db/migrate.ts", blank);
  await admin.query(`create database "${claimed}" template "${blank}"`);
  await runScript("src/test/claim-instance.ts", claimed);

  // Half as many again as there are cores: a file spends much of its time
  // waiting for Postgres or ffmpeg.
  const workers = Math.min(
    Math.ceil(availableParallelism() * 1.5),
    MAX_WORKERS
  );
  suite = Bun.spawn(
    [
      process.execPath,
      "test",
      `--parallel=${workers}`,
      "--timeout=30000",
      "--path-ignore-patterns=dist/**",
      "--preload=./src/test/isolate-file.ts",
      // The slowest files start first, by what the last run measured.
      `--timings=${TIMINGS}`,
      "--update-timings",
      ...process.argv.slice(2),
    ],
    {
      stdio: ["inherit", "inherit", "inherit"],
      env: {
        ...process.env,
        DB_POOL_MAX: process.env.DB_POOL_MAX || POOL_MAX,
        TEST_SERVER_URL: serverUrl,
        TEST_RUN: run,
        TEST_BLANK_DATABASE: blank,
        TEST_CLAIMED_DATABASE: claimed,
        TEST_STORAGE: storage,
      },
    }
  );
  const timer = setTimeout(() => {
    timedOut = true;
    console.error(`[run-tests] timed out after ${TIMEOUT_MS}ms`);
    killTree(suite!);
  }, TIMEOUT_MS);
  exitCode = await suite.exited;
  clearTimeout(timer);
} finally {
  await cleanUp();
}

process.exit(timedOut ? 124 : exitCode);
