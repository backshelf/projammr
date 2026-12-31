import { Hono } from "hono";
import { z } from "zod";
import type { AuthedEnv } from "../auth.js";
import {
  getSessionBranches,
  getSessionCommits,
  sessionBranchSchema,
  sessionCommitSchema,
  stateRefSchema,
} from "../db/queries/commits.js";
import { booleanQueryParam } from "../db/queries/pagination.js";
import { commitsQuerySchema } from "../hub/queries.js";
import {
  arrangementResponseSchema,
  sessionArrangement,
} from "../lib/arrangement.js";
import { describer, idParam, respond, validator } from "../lib/http.js";
import {
  deepDiffResponseSchema,
  deepDiffStates,
  diffStates,
  saveDiffSchema,
} from "../lib/save-diff.js";

const { describe } = describer("Repos");

const sessionBranchesSchema = z.array(sessionBranchSchema);
const sessionCommitsSchema = z.array(sessionCommitSchema);

const sessionCommitsQuerySchema = commitsQuerySchema.extend({
  /** Include full `saves.meta` JSONB blobs on covered saves; omitted by default. */
  includeMeta: booleanQueryParam,
});

const summaryDiffQuerySchema = z.object({
  /** `save:<id>` or `commit:<id>`: omit to compare `to` as the first save seen. */
  from: stateRefSchema.optional(),
  to: stateRefSchema,
});

const diffQuerySchema = z.object({
  /** `save:<id>` or `commit:<id>`: a commit stands for the save it names. */
  from: stateRefSchema,
  to: stateRefSchema,
});

const arrangementQuerySchema = z.object({
  /** `save:<id>` or `commit:<id>`: omit for the newest stored save on main. */
  ref: stateRefSchema.optional(),
});

/**
 * A session's dit history and UI diff routes. The session entity's mount has
 * already gated `/sessions/*` on the session in the path, so a viewer reads.
 */
export function sessionHistoryRoutes(): Hono<AuthedEnv> {
  const app = new Hono<AuthedEnv>({ strict: false });

  app.get(
    "/:id/branches",
    describe(
      "A session's active branches, each with its head commit hash, current " +
        "flag, and commit and save stats.",
      { schema: sessionBranchesSchema, description: "Branches fetched" },
      400,
      404
    ),
    idParam(),
    async (c) =>
      respond(
        c,
        sessionBranchesSchema,
        await getSessionBranches(c.req.valid("param").id)
      )
  );

  app.get(
    "/:id/commits",
    describe(
      "A session's commits across active branches, newest first. Each carries " +
        "the saves it covers, its author's name and its sample counts. " +
        "`branch` keeps one active branch's commits; `before` pages older " +
        "commits before that commit id; `limit` takes up to 500.",
      { schema: sessionCommitsSchema, description: "Commits fetched" },
      400,
      404
    ),
    idParam(),
    validator("query", sessionCommitsQuerySchema),
    async (c) => {
      const { limit, branch, before, includeMeta } = c.req.valid("query");
      return respond(
        c,
        sessionCommitsSchema,
        await getSessionCommits(c.req.valid("param").id, limit, {
          branch,
          before,
          includeMeta: includeMeta ?? false,
        })
      );
    }
  );

  app.get(
    "/:id/diff",
    describe(
      "Diff two states of a session. What changed between them, across " +
        "branches: each of `from` and `to` is `save:<id>` or `commit:<id>` (a commit stands " +
        "for the save it names). The answer is the diff the web draws, with " +
        "`from` and `to` as save ids. A reference outside the session is a " +
        "404; a save with no recorded metadata a 409.",
      { schema: saveDiffSchema, description: "Diff computed" },
      400,
      404,
      409
    ),
    idParam(),
    validator("query", summaryDiffQuerySchema),
    async (c) => {
      const { from, to } = c.req.valid("query");
      return respond(
        c,
        saveDiffSchema,
        await diffStates(c.req.valid("param").id, from, to)
      );
    }
  );

  app.get(
    "/:id/deep-diff",
    describe(
      "Compute a structured deep diff between two states of a session from " +
        "their stored dit trees and Text leaves (never reading opaque Blob " +
        "leaves). Each of `from` and `to` is `save:<id>` or `commit:<id>`. " +
        'Returns `status: "ok"` with the `DeepDiff`, `status: "pruned"` ' +
        'when either save\'s content is not stored, or `status: "unavailable"` ' +
        "when a save is unreadable or has no structured tree. A reference " +
        "outside the session is a 404.",
      { schema: deepDiffResponseSchema, description: "Deep diff computed" },
      400,
      404
    ),
    idParam(),
    validator("query", diffQuerySchema),
    async (c) => {
      const { from, to } = c.req.valid("query");
      return respond(
        c,
        deepDiffResponseSchema,
        await deepDiffStates(c.req.valid("param").id, from, to)
      );
    }
  );

  app.get(
    "/:id/arrangement",
    describe(
      "Where the clips and locators of one save sit on its Arrangement " +
        "timeline, read from its stored dit tree and Text leaves. `ref` is " +
        "`save:<id>` or `commit:<id>`; without it, the newest save of the " +
        'set\'s main branch whose content is stored. Returns `status: "ok"` ' +
        'with the save and its arrangement, `"no_content"` when no content is ' +
        'stored, `"raw"` for a save dit could not read, `"unsupported_daw"` or ' +
        '`"unavailable"`. A reference outside the session is a 404.',
      { schema: arrangementResponseSchema, description: "Arrangement read" },
      400,
      404
    ),
    idParam(),
    validator("query", arrangementQuerySchema),
    async (c) =>
      respond(
        c,
        arrangementResponseSchema,
        await sessionArrangement(
          c.req.valid("param").id,
          c.req.valid("query").ref
        )
      )
  );

  return app;
}
