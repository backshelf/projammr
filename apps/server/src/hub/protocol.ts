import { createMiddleware } from "hono/factory";
import { ApiError } from "../lib/http.js";

/** The HTTP header carrying the dit hub protocol version on requests and responses. */
export const DIT_PROTOCOL_VERSION_HEADER = "X-Dit-Protocol-Version";

/** Numeric version of the generic dit hub protocol implemented at `/api/dit/v1`. */
export const DIT_PROTOCOL_VERSION_NUMBER = 1 as const;

/** Wire string value of {@link DIT_PROTOCOL_VERSION_NUMBER}. */
export const DIT_PROTOCOL_VERSION = String(DIT_PROTOCOL_VERSION_NUMBER);

/**
 * Enforces and advertises the dit hub protocol version on every `/api/dit/v1/*`
 * request and response.
 *
 * - Sets `X-Dit-Protocol-Version: 1` on every reply, including errors.
 * - Rejects requests declaring an unsupported `X-Dit-Protocol-Version` with
 *   `426 Upgrade Required` and `code: "unsupported_protocol_version"`.
 */
export const ditProtocolVersion = createMiddleware(async (c, next) => {
  c.header(DIT_PROTOCOL_VERSION_HEADER, DIT_PROTOCOL_VERSION);

  const requested = c.req.header(DIT_PROTOCOL_VERSION_HEADER);
  if (requested !== undefined && requested.trim() !== DIT_PROTOCOL_VERSION) {
    throw new ApiError(426, {
      code: "unsupported_protocol_version",
      message: `Unsupported dit protocol version: ${requested.trim()}. Expected ${DIT_PROTOCOL_VERSION}.`,
      details: { supported: [DIT_PROTOCOL_VERSION_NUMBER] },
    });
  }

  await next();

  if (!c.res.headers.has(DIT_PROTOCOL_VERSION_HEADER)) {
    c.header(DIT_PROTOCOL_VERSION_HEADER, DIT_PROTOCOL_VERSION);
  }
});
