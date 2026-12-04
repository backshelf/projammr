import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { projectScope } from "../../db/queries/authorization.js";
import {
  getCommit,
  getSessionBranches,
  getSessionCommits,
  projectIdForCommit,
  sessionBranchSchema,
  sessionCommitSchema,
  stateRefSchema,
} from "../../db/queries/commits.js";
import { savesQuerySchema } from "../../db/queries/pagination.js";
import {
  deepDiffResponseSchema,
  deepDiffStates,
  diffStates,
  saveDiffSchema,
} from "../../lib/save-diff.js";
import {
  getRepo,
  listRepos,
  projectIdForRepo,
  repoWithSetsSchema,
} from "../../db/queries/repos.js";
import { defineTool } from "../spec.js";

/**
 * A repo as `list_repos` answers it: always carries `setCount`, and omits the
 * potentially large `sets` array unless `includeSets: true` is passed.
 */
const mcpRepoSchema = repoWithSetsSchema.omit({ sets: true }).extend({
  setCount: z.number(),
  sets: repoWithSetsSchema.shape.sets.optional(),
});

const listReposTool = defineTool({
  name: "list_repos",
  title: "List repos",
  description:
    "Every dit repo of a project, oldest first, each with its storage, last " +
    "push machine and adopted set count (`setCount`). Pass `includeSets: true` " +
    "to also include every adopted set and its branches with tip commits.",
  scope: "read",
  auth: {
    kind: "project",
    role: "viewer",
    projectId: ({ projectId }) => projectId,
  },
  idempotent: true,
  input: z.object({
    projectId: z.number().int(),
    includeSets: z
      .boolean()
      .optional()
      .describe(
        "Include each repo's adopted sets and branch tips. Omitted by default to keep responses lean."
      ),
  }),
  output: z.object({ repos: z.array(mcpRepoSchema) }),
  run: async (_actor, { projectId, includeSets }) => {
    const repos = await listRepos(projectId);
    return {
      repos: repos.map(({ sets, ...repo }) => ({
        ...repo,
        setCount: sets.length,
        ...(includeSets ? { sets } : {}),
      })),
    };
  },
});

const getRepoTool = defineTool({
  name: "get_repo",
  title: "Get a repo",
  description:
    "One dit repo with its storage, local paths, last push machine, and all " +
    "adopted sets with their active branches and tips.",
  scope: "read",
  auth: {
    kind: "resolved",
    label: "repo",
    role: "viewer",
    resolve: async ({ repoId }) => projectScope(await projectIdForRepo(repoId)),
  },
  idempotent: true,
  input: z.object({ repoId: z.number().int() }),
  output: repoWithSetsSchema,
  run: async (_actor, { repoId }) => getRepo(repoId),
});

const listBranchesTool = defineTool({
  name: "list_branches",
  title: "List session branches",
  description:
    "A session's active dit branches, main first then in creation order, each " +
    "with its head commit hash, current flag, and commit and save stats.",
  scope: "read",
  auth: {
    kind: "entity",
    entity: "session",
    role: "viewer",
    id: ({ sessionId }) => sessionId,
  },
  idempotent: true,
  input: z.object({ sessionId: z.number().int() }),
  output: z.object({ branches: z.array(sessionBranchSchema) }),
  run: async (_actor, { sessionId }) => ({
    branches: await getSessionBranches(sessionId),
  }),
});

const listCommitsTool = defineTool({
  name: "list_commits",
  title: "List session commits",
  description:
    "A session's dit commits across active branches, newest first, each with the saves it covers and `timeInSet`, the seconds the set was open across that window. " +
    "Pass `branch` to keep one branch's commits (an unknown branch answers none), `since` (an ISO instant) to keep those committed after it, or `before` (a commit id) to page older commits.",
  scope: "read",
  auth: {
    kind: "entity",
    entity: "session",
    role: "viewer",
    id: ({ sessionId }) => sessionId,
  },
  idempotent: true,
  input: savesQuerySchema.extend({
    sessionId: z.number().int(),
    branch: z.string().optional(),
    since: z.iso.datetime({ offset: true }).optional(),
    before: z.number().int().positive().optional(),
  }),
  output: z.object({ commits: z.array(sessionCommitSchema) }),
  run: async (_actor, { sessionId, branch, since, before, limit }) => ({
    commits: await getSessionCommits(sessionId, limit, {
      branch,
      since: since === undefined ? undefined : new Date(since),
      before,
    }),
  }),
});

const getCommitTool = defineTool({
  name: "get_commit",
  title: "Get a commit",
  description:
    "One dit commit with every save it covers, each with its meta. Its `timeInSet` is the seconds the set was open across the window it covers, null when none.",
  scope: "read",
  auth: {
    kind: "resolved",
    label: "commit",
    role: "viewer",
    resolve: async ({ id }) => projectScope(await projectIdForCommit(id)),
  },
  idempotent: true,
  input: z.object({ id: z.number().int() }),
  output: sessionCommitSchema,
  run: async (_actor, { id }) => {
    const commit = await getCommit(id);
    if (!commit) throw new HTTPException(404, { message: "commit not found" });
    return commit;
  },
});

const diffCommitsTool = defineTool({
  name: "diff_commits",
  title: "Diff two states of a session",
  description:
    "What changed between two states of a session, across branches, in the shape the web's diff draws " +
    "(chips, readouts, tracks, samples). `from` and `to` are `save:<id>` or `commit:<id>`; a commit stands for the save it names. " +
    "Pass `deep: true` to also include structured deep diff detail (mixer, devices, parameters, clips, automation) or its pruned/unavailable status.",
  scope: "read",
  auth: {
    kind: "entity",
    entity: "session",
    role: "viewer",
    id: ({ sessionId }) => sessionId,
  },
  idempotent: true,
  input: z.object({
    sessionId: z.number().int(),
    from: stateRefSchema,
    to: stateRefSchema,
    deep: z
      .boolean()
      .optional()
      .describe(
        "Include structured deep diff detail computed from stored save trees, or pruned/unavailable status."
      ),
  }),
  output: saveDiffSchema.extend({
    deep: deepDiffResponseSchema.optional(),
  }),
  run: async (_actor, { sessionId, from, to, deep }) => {
    const summary = await diffStates(sessionId, from, to);
    if (!deep) return summary;
    return {
      ...summary,
      deep: await deepDiffStates(sessionId, from, to),
    };
  },
});

export const REPO_TOOLS = [
  listReposTool,
  getRepoTool,
  listBranchesTool,
  listCommitsTool,
  getCommitTool,
  diffCommitsTool,
];
