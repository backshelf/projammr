"use server";

import { serverApi } from "@/lib/server-api";
import type { ActionError, FeedbackPage } from "@workspace/api/api";
import { toActionResult } from "@workspace/api/lib/action-result";

export const getFeedback = async (
  projectId: number,
  query: { show: "open" | "unread"; limit: number; offset?: number }
): Promise<FeedbackPage | ActionError> => {
  const res = await serverApi.GET("/api/projects/{id}/feedback", {
    params: {
      path: { id: String(projectId) },
      query: {
        show: query.show,
        limit: query.limit,
        offset: query.offset ?? 0,
      },
    },
  });

  return toActionResult(res, "Failed to load feedback");
};
