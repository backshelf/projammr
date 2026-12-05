/**
 * Prints a one-time password reset link for an account, the same thing
 * `POST /admin/users/:id/reset-link` returns — for the operator locked out of
 * the admin surface itself: `docker compose exec api bun dist/scripts/reset-link.js <email>`.
 * Honours the instance's configured reset-link lifetime; clears the address's
 * sign-in lockout the same way the admin route does.
 */
import { pathToFileURL } from "node:url";
import { db } from "../src/db/index.js";
import { findAccountIdByEmail } from "../src/db/queries/instance-users.js";
import { mintResetLink } from "../src/db/queries/reset-link.js";
import { reloadInstanceSettings } from "../src/db/queries/settings.js";
import { clearLockout } from "../src/db/queries/signin-attempts.js";
import { log } from "../src/lib/log.js";

const logger = log("reset-link");

export type ResetLinkDeps = {
  reloadSettings: () => Promise<unknown>;
  findUser: (email: string) => Promise<string | null>;
  mintLink: (userId: string) => Promise<string>;
  clearLockout: (email: string) => Promise<void>;
  closeDb: () => Promise<void>;
  logInfo: (message: string, fields?: Record<string, unknown>) => void;
  logError: (message: string, fields?: Record<string, unknown>) => void;
  writeStdout: (line: string) => void;
};

const defaultDeps: ResetLinkDeps = {
  reloadSettings: reloadInstanceSettings,
  findUser: findAccountIdByEmail,
  mintLink: mintResetLink,
  clearLockout,
  closeDb: () => db.$client.end(),
  logInfo: (message, fields) => logger.info(message, fields),
  logError: (message, fields) => logger.error(message, fields),
  writeStdout: (line) => console.log(line),
};

export async function runResetLink(
  email: string | undefined,
  deps: ResetLinkDeps = defaultDeps
): Promise<number> {
  if (!email) {
    deps.logError("usage: reset-link.ts <email>");
    return 1;
  }

  try {
    await deps.reloadSettings();
    const userId = await deps.findUser(email);
    if (!userId) {
      deps.logError("no account holds that email", { email });
      return 1;
    }

    const url = await deps.mintLink(userId);
    await deps.clearLockout(email);
    // Never log the secret reset token; only print the URL to stdout.
    deps.logInfo("minted reset link", { email });
    deps.writeStdout(url);
    return 0;
  } finally {
    await deps.closeDb();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  process.exitCode = await runResetLink(process.argv[2]);
}
