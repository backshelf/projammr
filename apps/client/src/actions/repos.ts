"use server";

import { serverApi } from "@/lib/server-api";
import type { ActionError, Repo } from "@workspace/api/api";
import { written } from "@/lib/write-action";
import { toActionResult } from "@workspace/api/lib/action-result";

export async function getRepo(repoId: number): Promise<Repo | ActionError> {
  const res = await serverApi.GET("/api/dit/v1/repos/{id}", {
    params: { path: { id: String(repoId) } },
  });

  return toActionResult(res, "Failed to read the repository");
}

export async function getProjectRepos(
  projectId: number
): Promise<Repo[] | ActionError> {
  const res = await serverApi.GET("/api/projects/{id}/repos", {
    params: { path: { id: String(projectId) } },
  });

  return toActionResult(res, "Failed to read the project's repositories");
}

/** Switches push-samples for every repository of the project at once. */
export async function setProjectPushSamples(
  projectId: number,
  pushSamples: boolean
): Promise<Repo[] | ActionError> {
  const res = await serverApi.PATCH("/api/projects/{id}/repos", {
    params: { path: { id: String(projectId) } },
    body: { pushSamples },
  });

  return written(toActionResult(res, "Failed to update the repositories"));
}

export async function setRepoPushSamples(
  repoId: number,
  pushSamples: boolean
): Promise<Repo | ActionError> {
  const res = await serverApi.PATCH("/api/dit/v1/repos/{id}", {
    params: { path: { id: String(repoId) } },
    body: { pushSamples },
  });

  return written(toActionResult(res, "Failed to update the repository"));
}
