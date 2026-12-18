import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { projectScope } from "../db/queries/authorization.js";
import {
  deleteBranch,
  renameBranch,
  renameBranchBodySchema,
  renamedBranchSchema,
} from "../db/queries/branches.js";
import {
  commitRecord,
  commitRecordSchema,
  commitsPushedSchema,
  getSessionBranches,
  getSessionCommits,
  projectIdForCommit,
  pushCommitsBodySchema,
  pushSavesBodySchema,
  recordCommits,
  recordSaves,
  savesPushedSchema,
  sessionBranchSchema,
  sessionCommitSchema,
} from "../db/queries/commits.js";
import {
  acceptObjects,
  fetchObjectsBodySchema,
  heldObjects,
  missingObjects,
  missingObjectsBodySchema,
  missingObjectsSchema,
  objectsUploadedSchema,
} from "../db/queries/objects.js";
import { savesQuerySchema } from "../db/queries/pagination.js";
import {
  adoptSet,
  adoptSetBodySchema,
  getRepo,
  patchRepoSchema,
  projectIdForRepo,
  renameSet,
  renameSetBodySchema,
  renamedSetSchema,
  repoSetSchema,
  repoWithSetsSchema,
  sessionOfSet,
  setPushSamples,
} from "../db/queries/repos.js";
import {
  pushSegmentsBodySchema,
  recordSegments,
  segmentsPushedSchema,
} from "../db/queries/segments.js";
import { instancePolicy, uploadLimitBytes } from "../lib/instance-policy.js";
import type { ProjectIdResolver } from "../middleware/authorize-project.js";
import { positiveInt, segments } from "../middleware/request-refs.js";
import { DIT_PROTOCOL_VERSION_NUMBER } from "./protocol.js";

/**
 * Shared query parameters for commit listings (`/dit/v1/repos/:id/sets/:setId/commits`
 * and Projammr's `/sessions/:id/commits`).
 */
export const commitsQuerySchema = savesQuerySchema.extend({
  /** Keeps the commits on the active branch of this name; omit for all active branches. */
  branch: z.string().optional(),
  /** Cursor commit id to page commits older than that commit. */
  before: z.coerce.number().int().positive().optional(),
});

/** Hub capability and pack upload limits returned by `GET /api/dit/v1/limits`. */
export const hubLimitsSchema = z.object({
  /** Generic dit hub protocol version implemented by this mount. */
  protocolVersion: z.literal(DIT_PROTOCOL_VERSION_NUMBER),
  /** Maximum pack upload size accepted by `POST /api/dit/v1/repos/:id/objects`. */
  maxBytes: z.number().int().positive(),
  /** Whether the instance forces sample uploads for every repo. */
  pushSamplesEverywhere: z.boolean(),
});

/** Repository response on `/api/dit/v1/repos/:id`, advertising `protocolVersion`. */
export const hubRepoSchema = repoWithSetsSchema.extend({
  protocolVersion: z.literal(DIT_PROTOCOL_VERSION_NUMBER),
});

/**
 * `/api/dit/v1/repos/:id/...` project resolver.
 * Path segments are `["api", "dit", "v1", "repos", "<id>", ...]`.
 */
export const resolveHubRepoRoute: ProjectIdResolver = async (c) => {
  const id = positiveInt(segments(c)[4]);
  return id == null ? null : projectScope(await projectIdForRepo(id));
};

/**
 * `/api/dit/v1/commits/:id` project resolver.
 * Path segments are `["api", "dit", "v1", "commits", "<id>"]`.
 */
export const resolveHubCommitRoute: ProjectIdResolver = async (c) => {
  const id = positiveInt(segments(c)[4]);
  return id == null ? null : projectScope(await projectIdForCommit(id));
};

/** The backing session holding a set of `repoId`; throws 404 if not adopted. */
export async function setSession(
  repoId: number,
  ditSetId: string
): Promise<number> {
  const sessionId = await sessionOfSet(repoId, ditSetId);
  if (sessionId == null) {
    throw new HTTPException(404, { message: "Set not adopted in this repo" });
  }
  return sessionId;
}

/** Reads instance pack upload limits and protocol version for `GET /api/dit/v1/limits`. */
export function getHubLimits() {
  const policy = instancePolicy();
  return {
    protocolVersion: DIT_PROTOCOL_VERSION_NUMBER,
    maxBytes: uploadLimitBytes(policy),
    pushSamplesEverywhere: policy.limits.pushSamplesEverywhere === true,
  };
}

/** Active branches of `(repoId, ditSetId)`, decoupled from Projammr session ids. */
export async function getSetBranches(repoId: number, ditSetId: string) {
  const sessionId = await setSession(repoId, ditSetId);
  return getSessionBranches(sessionId);
}

/** Commit history of `(repoId, ditSetId)`, newest first, decoupled from Projammr session ids. */
export async function getSetCommits(
  repoId: number,
  ditSetId: string,
  opts: { limit: number; branch?: string; before?: number }
) {
  const sessionId = await setSession(repoId, ditSetId);
  return getSessionCommits(sessionId, opts.limit, {
    branch: opts.branch,
    before: opts.before,
  });
}

export {
  acceptObjects,
  adoptSet,
  adoptSetBodySchema,
  commitRecord,
  commitRecordSchema,
  commitsPushedSchema,
  deleteBranch,
  fetchObjectsBodySchema,
  getRepo,
  heldObjects,
  missingObjects,
  missingObjectsBodySchema,
  missingObjectsSchema,
  objectsUploadedSchema,
  patchRepoSchema,
  pushCommitsBodySchema,
  pushSavesBodySchema,
  pushSegmentsBodySchema,
  recordCommits,
  recordSaves,
  recordSegments,
  renameBranch,
  renameBranchBodySchema,
  renameSet,
  renameSetBodySchema,
  renamedBranchSchema,
  renamedSetSchema,
  repoSetSchema,
  savesPushedSchema,
  segmentsPushedSchema,
  sessionBranchSchema,
  sessionCommitSchema,
  setPushSamples,
};
