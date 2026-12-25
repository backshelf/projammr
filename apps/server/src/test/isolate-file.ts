/**
 * Preloaded by `scripts/run-tests.ts` ahead of every test file, before anything
 * reads the environment: points the file at a database and a storage directory
 * nobody else uses. A bare `bun test` skips it and runs on `DATABASE_URL`.
 *
 * The database is a copy of a migrated one an administrator has claimed, so a
 * file's own first sign-up is an ordinary account.
 */
import { mkdir, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { SQL } from "bun";
import { databaseUrl } from "./run-databases.js";

const serverUrl = process.env.TEST_SERVER_URL!;
const worker = `w${process.env.JEST_WORKER_ID ?? 0}`;
const prefix = `${process.env.TEST_RUN}_${worker}_`;
const directory = join(process.env.TEST_STORAGE!, worker);

const server = new SQL(serverUrl, { max: 1 });
// The worker's earlier files are done with theirs.
const finished: { datname: string }[] =
  await server`select datname from pg_database where starts_with(datname, ${prefix})`;
for (const { datname } of finished) {
  await server.unsafe(`drop database if exists "${datname}" with (force)`);
}
for (const entry of await readdir(directory).catch(() => [])) {
  await rm(join(directory, entry), { recursive: true, force: true });
}

const id = crypto.randomUUID().slice(0, 8);
const database = `${prefix}${id}`;
await server.unsafe(
  `create database "${database}" template "${process.env.TEST_CLAIMED_DATABASE}"`
);
// Nothing here has to survive a crash, so no commit waits for the disk.
await server.unsafe(
  `alter database "${database}" set synchronous_commit = off`
);
await server.close();

const staticRoot = join(directory, id);
for (const kind of ["assets", "images", "analysis"]) {
  await mkdir(join(staticRoot, kind), { recursive: true });
}

process.env.DATABASE_URL = databaseUrl(serverUrl, database);
process.env.STATIC_ROOT = staticRoot;
