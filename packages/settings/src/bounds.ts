/*
 * The outer bounds of instance settings that something besides the settings
 * is built from: a transport's body cap, Better Auth's own password bounds, a
 * form's fallback rule. The settings' schemas take their ranges from here too,
 * so each number has one definition.
 *
 * This module imports nothing: the web client's `next.config.ts` reads it, and
 * Next loads a config's imports with plain `require`, which cannot follow the
 * `.js` specifiers the rest of this package uses.
 */

/**
 * The largest upload any instance can be set to take, in MiB: the schema
 * maximum of `instance-limits.maxUploadMb`, and the ceiling the API's and the
 * web client's body caps are built at, so that the setting, not the
 * transport, refuses a file, and raising it needs no rebuild.
 */
export const MAX_UPLOAD_CEILING_MB = 2048;

/**
 * Room above the file for the rest of an upload request: the multipart
 * boundaries and part headers (a few hundred bytes each) and the form's text
 * fields (ids, timestamps, a file path, a fingerprint). Both `apps/server`
 * and `apps/client`'s Next.js proxy add this to `MAX_UPLOAD_CEILING_MB` so a
 * file right at the ceiling fits without truncation.
 */
export const UPLOAD_ENVELOPE_MB = 1;
export const UPLOAD_ENVELOPE_BYTES = UPLOAD_ENVELOPE_MB * 1024 * 1024;
export const MAX_REQUEST_BODY_BYTES =
  (MAX_UPLOAD_CEILING_MB + UPLOAD_ENVELOPE_MB) * 1024 * 1024;

/**
 * The shortest and longest password any instance can require: the range of
 * `instance-access.passwordMin` and `passwordMax`, and the bounds Better Auth
 * is built with, since it copies its own out of its options once. The
 * instance's own rule is checked per request inside them.
 */
export const PASSWORD_LENGTH_FLOOR = 8;
export const PASSWORD_LENGTH_CEILING = 128;
