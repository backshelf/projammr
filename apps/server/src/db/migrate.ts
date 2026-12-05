/**
 * Applies pending migrations and exits: `pnpm migrate` in development, and the
 * first thing the API container does. A failure propagates as a non-zero exit
 * so nothing starts against a schema that is behind.
 */
import { mcpEnabled } from "../lib/env.js";
import { log } from "../lib/log.js";
import { db } from "./index.js";
import { applyMigrations } from "./migrator.js";

const logger = log("migrate");

try {
  await applyMigrations(db.$client, {
    afterMigrate: mcpEnabled
      ? async () => {
          // The OAuth provider inserts its resource row when the auth instance
          // initialises. Running inside `MIGRATION_LOCK` ensures concurrent
          // replicas booting together on a fresh database serialise rather than
          // racing on the duplicate-row check. Imported only now: the tables
          // must exist before initialisation reads them.
          const { auth } = await import("../auth.js");
          await auth.$context;
          logger.info("oauth resource seeded");
        }
      : undefined,
  });
  logger.info("migrations applied");
} finally {
  await db.$client.end();
}
