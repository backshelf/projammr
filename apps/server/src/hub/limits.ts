import { Hono } from "hono";
import type { AuthedEnv } from "../auth.js";
import { describer, respond } from "../lib/http.js";
import { getHubLimits, hubLimitsSchema } from "./queries.js";

const { describe } = describer("Dit Hub");

/** Generic dit hub capability and pack upload limits (`GET /api/dit/v1/limits`). */
export function hubLimitsRoutes(): Hono<AuthedEnv> {
  const app = new Hono<AuthedEnv>({ strict: false });

  app.get(
    "/limits",
    describe(
      "Get dit hub protocol capabilities and pack upload limits. Clients split object packs to stay within `maxBytes`.",
      {
        schema: hubLimitsSchema,
        description: "Dit hub limits and protocol version",
      },
      401,
      426
    ),
    (c) => respond(c, hubLimitsSchema, getHubLimits())
  );

  return app;
}
