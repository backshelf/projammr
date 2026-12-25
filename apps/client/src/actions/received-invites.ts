"use server";

import { serverApi } from "@/lib/server-api";
import { written } from "@/lib/write-action";
import type { ActionError, ReceivedInvite } from "@workspace/api/api";
import {
  toActionOutcome,
  toActionResult,
} from "@workspace/api/lib/action-result";

const GONE = { 404: "This invite is no longer open" };

/** The invites waiting for the signed-in user. */
export const getReceivedInvites = async (): Promise<
  ReceivedInvite[] | ActionError
> => {
  const res = await serverApi.GET("/api/me/invites");
  return toActionResult(res, "Failed to load your invites");
};

/** Whether the signed-in user has joined a project before. */
export const getMembershipHistory = async (): Promise<
  { joinedBefore: boolean } | ActionError
> => {
  const res = await serverApi.GET("/api/me/membership-history");
  return toActionResult(res, "Failed to load your projects");
};

export const acceptReceivedInvite = async (
  id: number
): Promise<{ projectId: number } | ActionError> => {
  const res = await serverApi.POST("/api/me/invites/{id}/accept", {
    params: { path: { id: String(id) } },
  });
  return written(
    toActionResult(res, "Failed to accept invite", { messages: GONE })
  );
};

export const declineReceivedInvite = async (
  id: number
): Promise<{ declined: true } | ActionError> => {
  const res = await serverApi.POST("/api/me/invites/{id}/decline", {
    params: { path: { id: String(id) } },
  });
  return written(
    toActionOutcome(
      res,
      "Failed to decline invite",
      { declined: true } as const,
      { messages: GONE }
    )
  );
};
