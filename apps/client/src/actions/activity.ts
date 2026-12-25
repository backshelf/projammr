"use server";

import { type FeedQuery, projectFeed } from "@/lib/shared-reads";
import { serverApi } from "@/lib/server-api";
import type { ActionError, ProjectFeed } from "@workspace/api/api";

/** A page of what happened in a project, or to one thing in it, newest first. */
export async function getProjectFeed(
  projectId: number,
  query: FeedQuery
): Promise<ProjectFeed | ActionError> {
  return projectFeed(serverApi, projectId, query);
}
