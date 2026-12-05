import { HTTPException } from "hono/http-exception";
import { idValue } from "../../lib/http.js";

/**
 * Parses a numeric MCP resource template parameter as a positive 32-bit
 * integer. Invalid or out-of-range values throw 400 before reaching Postgres.
 */
export function parseResourceId(raw: string | undefined, name: string): number {
  const parsed = idValue.safeParse(raw ?? "");
  if (!parsed.success) {
    throw new HTTPException(400, {
      message: `Invalid ${name}: expected a positive integer`,
    });
  }
  return parsed.data;
}
