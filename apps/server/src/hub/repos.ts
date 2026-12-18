import { Hono } from "hono";
import { z } from "zod";
import type { AuthedEnv } from "../auth.js";
import {
  describer,
  errors,
  idParam,
  idValue,
  json,
  params,
  respond,
  validator,
} from "../lib/http.js";
import { optionalPushMachine } from "../lib/push-machine.js";
import { gatedProject } from "../middleware/authorize-project.js";
import { logCreate } from "../routes/activity-log.js";
import { DIT_PROTOCOL_VERSION_NUMBER } from "./protocol.js";
import {
  adoptSet,
  adoptSetBodySchema,
  getRepo,
  hubRepoSchema,
  patchRepoSchema,
  renameSet,
  renameSetBodySchema,
  renamedSetSchema,
  repoSetSchema,
  setPushSamples,
} from "./queries.js";

const { describe, route } = describer("Dit Hub");

/**
 * Generic dit hub repository routes (`/api/dit/v1/repos/:id/...`).
 * Mounted behind `resolveHubRepoRoute` so non-members receive 404.
 */
export function hubRepoRoutes(): Hono<AuthedEnv> {
  const app = new Hono<AuthedEnv>({ strict: false });

  app.get(
    "/:id",
    describe(
      "Get a repo with its adopted sets and active branches",
      { schema: hubRepoSchema, description: "The repo" },
      400,
      401,
      404,
      426
    ),
    idParam(),
    async (c) =>
      respond(c, hubRepoSchema, {
        ...(await getRepo(c.req.valid("param").id)),
        protocolVersion: DIT_PROTOCOL_VERSION_NUMBER,
      })
  );

  app.patch(
    "/:id",
    describe(
      "Change a repo's push-samples switch. Editors only. While the " +
        "instance pushes samples from every repository the switch is locked " +
        "on and turning it off is refused with 409. Answers the repo.",
      { schema: hubRepoSchema, description: "The repo" },
      400,
      401,
      403,
      404,
      409,
      426
    ),
    idParam(),
    validator("json", patchRepoSchema),
    async (c) =>
      respond(c, hubRepoSchema, {
        ...(await setPushSamples(
          c.req.valid("param").id,
          c.req.valid("json").pushSamples
        )),
        protocolVersion: DIT_PROTOCOL_VERSION_NUMBER,
      })
  );

  app.post(
    "/:id/sets",
    route({
      description:
        "Adopt a set into a repo. Links the named session of the project, or " +
        "creates one named after the file on the named track, and logs its " +
        "creation unless `quiet` is true. A set already adopted answers with " +
        "its session.",
      responses: {
        201: json(repoSetSchema, "A session was created for the set"),
        200: json(repoSetSchema, "The set is held by an existing session"),
        ...errors(400, 401, 403, 404, 409, 426),
      },
    }),
    idParam(),
    validator("json", adoptSetBodySchema),
    async (c) => {
      const { id } = c.req.valid("param");
      const projectId = gatedProject(c);
      const userId = c.get("user").id;
      const body = c.req.valid("json");
      const machine = await optionalPushMachine(c.req.raw.headers, userId);
      const { created, ...set } = await adoptSet(
        { id, projectId },
        userId,
        body,
        machine
      );
      if (created && !body.quiet) {
        await logCreate(c, "session", projectId, set.sessionId);
      }
      return respond(c, repoSetSchema, set, created ? 201 : 200);
    }
  );

  app.post(
    "/:id/sets/:setId/rename",
    describe(
      "Rename an adopted set while preserving its lineage and track " +
        "link. Updates the set name to the file stem of `newFileName`, " +
        "optionally updates `localFilepath`, and clears `missingAt`.",
      { schema: renamedSetSchema, description: "Set renamed" },
      400,
      401,
      403,
      404,
      426
    ),
    params({ id: idValue, setId: z.string().trim().min(1) }),
    validator("json", renameSetBodySchema),
    async (c) => {
      const { id, setId } = c.req.valid("param");
      const projectId = gatedProject(c);
      const userId = c.get("user").id;
      const body = c.req.valid("json");
      const machine = await optionalPushMachine(c.req.raw.headers, userId);
      const renamed = await renameSet({ id, projectId }, setId, body, machine);
      return respond(c, renamedSetSchema, renamed);
    }
  );

  return app;
}
