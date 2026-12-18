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
import { pushMachine } from "../lib/push-machine.js";
import {
  commitsPushedSchema,
  commitsQuerySchema,
  deleteBranch,
  getSetBranches,
  getSetCommits,
  pushCommitsBodySchema,
  pushSavesBodySchema,
  pushSegmentsBodySchema,
  recordCommits,
  recordSaves,
  recordSegments,
  renameBranch,
  renameBranchBodySchema,
  renamedBranchSchema,
  savesPushedSchema,
  segmentsPushedSchema,
  sessionBranchSchema,
  sessionCommitSchema,
  setSession,
} from "./queries.js";

const { describe, describeRaw, route } = describer("Dit Hub");

const setBranchesSchema = z.array(sessionBranchSchema);
const setCommitsSchema = z.array(sessionCommitSchema);

const setParams = () =>
  params({
    id: idValue,
    setId: z.string().trim().min(1),
  });

const setBranchParams = () =>
  params({
    id: idValue,
    setId: z.string().trim().min(1),
    branch: z.string().min(1),
  });

/**
 * Generic dit hub history and branch routes under `/api/dit/v1/repos/:id/...`.
 * Mounted behind `resolveHubRepoRoute`: editors push and mutate branches,
 * viewers read set branches/commits, non-members get 404.
 */
export function hubHistoryRoutes(): Hono<AuthedEnv> {
  const app = new Hono<AuthedEnv>({ strict: false });

  app.post(
    "/:id/saves",
    describe(
      "Record the saves dit made on a branch of a set. A save already " +
        "recorded has its metadata refreshed; a save recorded at " +
        "the same time without content is given the content. The first " +
        "mention of a branch creates it. The `X-Machine-Id` header names the " +
        "pushing machine, which a save naming that machine's name takes as its " +
        "own: a 409 `machine_not_registered` when no machine holds the id, a " +
        "401 when it was removed.",
      { schema: savesPushedSchema, description: "Saves recorded" },
      400,
      401,
      403,
      404,
      409,
      426
    ),
    idParam(),
    validator("json", pushSavesBodySchema),
    async (c) => {
      const { id } = c.req.valid("param");
      const body = c.req.valid("json");
      const sessionId = await setSession(id, body.ditSetId);
      const machine = await pushMachine(c.req.raw.headers, c.get("user").id);
      const saved = await recordSaves({
        repoId: id,
        sessionId,
        machine,
        branch: body.branch,
        saves: body.saves,
        localPath: body.localPath,
        localFilepath: body.localFilepath,
      });
      return respond(c, savesPushedSchema, { saved });
    }
  );

  app.post(
    "/:id/segments",
    describe(
      "Record the spans of time a set was open. A span pushed again keeps its " +
        "start and takes the later of its ends, so a re-push counts once. The " +
        "`X-Machine-Id` header names the pushing machine, as for saves.",
      { schema: segmentsPushedSchema, description: "Segments recorded" },
      400,
      401,
      403,
      404,
      409,
      426
    ),
    idParam(),
    validator("json", pushSegmentsBodySchema),
    async (c) => {
      const { id } = c.req.valid("param");
      const body = c.req.valid("json");
      const sessionId = await setSession(id, body.ditSetId);
      const machine = await pushMachine(c.req.raw.headers, c.get("user").id);
      const recorded = await recordSegments({
        sessionId,
        machine,
        segments: body.segments,
      });
      return respond(c, segmentsPushedSchema, { recorded });
    }
  );

  app.post(
    "/:id/commits",
    route({
      description:
        "Record commits on a branch of a set, in order. Each continues the " +
        "branch head, names saves already recorded and objects the repo " +
        "holds, and marks those saves' content stored. A commit the repo " +
        "already has changes nothing. The `X-Machine-Id` header names the " +
        "pushing machine, as for saves.",
      responses: {
        201: json(commitsPushedSchema, "Commits recorded"),
        200: json(commitsPushedSchema, "Every commit was already recorded"),
        ...errors(400, 401, 403, 404, 409, 426),
      },
    }),
    idParam(),
    validator("json", pushCommitsBodySchema),
    async (c) => {
      const { id } = c.req.valid("param");
      const body = c.req.valid("json");
      const userId = c.get("user").id;
      const sessionId = await setSession(id, body.ditSetId);
      const machine = await pushMachine(c.req.raw.headers, userId);
      const inserted = await recordCommits({
        repoId: id,
        sessionId,
        userId,
        machine,
        branch: body.branch,
        commits: body.commits,
      });
      return respond(
        c,
        commitsPushedSchema,
        { inserted },
        inserted > 0 ? 201 : 200
      );
    }
  );

  app.get(
    "/:id/sets/:setId/branches",
    describe(
      "List active branches of an adopted set, each with its head commit hash, " +
        "current flag, and commit and save stats.",
      { schema: setBranchesSchema, description: "Branches fetched" },
      400,
      401,
      404,
      426
    ),
    setParams(),
    async (c) => {
      const { id, setId } = c.req.valid("param");
      return respond(c, setBranchesSchema, await getSetBranches(id, setId));
    }
  );

  app.get(
    "/:id/sets/:setId/commits",
    describe(
      "List commits of an adopted set across active branches, newest first. " +
        "Supports optional `branch` filtering, `before` cursor pagination, and " +
        "`limit` up to 500.",
      { schema: setCommitsSchema, description: "Commits fetched" },
      400,
      401,
      404,
      426
    ),
    setParams(),
    validator("query", commitsQuerySchema),
    async (c) => {
      const { id, setId } = c.req.valid("param");
      const { limit, branch, before } = c.req.valid("query");
      return respond(
        c,
        setCommitsSchema,
        await getSetCommits(id, setId, { limit, branch, before })
      );
    }
  );

  app.patch(
    "/:id/sets/:setId/branches/:branch",
    describe(
      "Rename an active branch of an adopted set. Refuses `main` or invalid " +
        "branch names with 400, active-name collisions with 409, and missing " +
        "sets or branches with 404.",
      { schema: renamedBranchSchema, description: "Branch renamed" },
      400,
      401,
      403,
      404,
      409,
      426
    ),
    setBranchParams(),
    validator("json", renameBranchBodySchema),
    async (c) => {
      const { id, setId, branch } = c.req.valid("param");
      const { name } = c.req.valid("json");
      const sessionId = await setSession(id, setId);
      const renamed = await renameBranch(sessionId, branch, name);
      return respond(c, renamedBranchSchema, renamed);
    }
  );

  app.delete(
    "/:id/sets/:setId/branches/:branch",
    describeRaw(
      "Soft-delete an active branch of an adopted set. Refuses `main` with " +
        "400. Preserves all commits, saves and time segments, and recalculates " +
        "`currentBranchId` when the deleted branch was current.",
      { status: 204, description: "Branch soft-deleted" },
      400,
      401,
      403,
      404,
      426
    ),
    setBranchParams(),
    async (c) => {
      const { id, setId, branch } = c.req.valid("param");
      const sessionId = await setSession(id, setId);
      await deleteBranch(sessionId, branch);
      return c.body(null, 204);
    }
  );

  return app;
}
