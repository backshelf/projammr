import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import type { AuthedEnv } from "../auth.js";
import { describer, errors, idParam, json, respond } from "../lib/http.js";
import { commitRecord, commitRecordSchema } from "./queries.js";

const { route } = describer("Dit Hub");

/**
 * Generic dit hub commit lookup route (`GET /api/dit/v1/commits/:id`).
 * Mounted behind `resolveHubCommitRoute` so members of any role may read and
 * non-members receive 404.
 */
export function hubCommitRoutes(): Hono<AuthedEnv> {
  const app = new Hono<AuthedEnv>({ strict: false });

  app.get(
    "/:id",
    route({
      description:
        "A commit's own record: its hash and its parent's, the hash of the " +
        "save it names, its message, kind and time, the branch it is on, and " +
        "the repo, project, set and session it belongs to. `ditSetId` is the " +
        "set's identity in dit, null when the session has none.",
      responses: {
        200: json(commitRecordSchema, "The commit"),
        ...errors(400, 401, 404, 426),
      },
    }),
    idParam(),
    async (c) => {
      const { id } = c.req.valid("param");
      const commit = await commitRecord(id);
      if (!commit) {
        throw new HTTPException(404, { message: "Commit not found" });
      }
      return respond(c, commitRecordSchema, commit);
    }
  );

  return app;
}
