import { hashPassword, verifyPassword } from "better-auth/crypto";
import { createHmac, timingSafeEqual } from "node:crypto";
import { DAY_MS } from "./duration.js";
import { betterAuthSecret } from "./env.js";

/** How long a visitor who gave a share link's password may come back without it. */
export const UNLOCK_MS = 7 * DAY_MS;

/** Account passwords and share link passwords are hashed the same way. */
export const hashSharePassword = (password: string): Promise<string> =>
  hashPassword(password);

export const verifySharePassword = (
  hash: string,
  password: string
): Promise<boolean> => verifyPassword({ hash, password });

/** The cookie one link's unlock is kept in: a visitor may hold several links. */
export const unlockCookieName = (token: string) => `share_unlock_${token}`;

/**
 * Signs the link's password hash along with its token and the expiry. The hash
 * is salted, so setting a password, even the same one again, ends every unlock
 * given before it.
 */
const signature = (token: string, passwordHash: string, expiresAt: number) =>
  createHmac("sha256", betterAuthSecret)
    .update(`share-unlock\0${token}\0${passwordHash}\0${expiresAt}`)
    .digest();

export function signUnlock(
  token: string,
  passwordHash: string,
  now = Date.now()
): string {
  const expiresAt = now + UNLOCK_MS;
  return `${expiresAt}.${signature(token, passwordHash, expiresAt).toString("base64url")}`;
}

export function isUnlocked(
  token: string,
  passwordHash: string,
  unlock: string | undefined,
  now = Date.now()
): boolean {
  const [stamp, mac, ...rest] = (unlock ?? "").split(".");
  if (!stamp || !mac || rest.length > 0) return false;
  const expiresAt = Number(stamp);
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= now) return false;
  const given = Buffer.from(mac, "base64url");
  const expected = signature(token, passwordHash, expiresAt);
  return given.length === expected.length && timingSafeEqual(given, expected);
}
