"use server";

import { serverApi } from "@/lib/server-api";
import { written } from "@/lib/write-action";
import {
  toActionOutcome,
  toActionResult,
} from "@workspace/api/lib/action-result";
import type {
  ActionError,
  CandidateAudio,
  LinkTrackAudiosResult,
} from "@workspace/api/api";

export const linkTrackAudios = async (
  trackId: number,
  assetIds: number[]
): Promise<LinkTrackAudiosResult | ActionError> => {
  const res = await serverApi.POST("/api/tracks/{id}/audios", {
    params: { path: { id: String(trackId) } },
    body: { assetIds },
  });

  return written(toActionResult(res, "Failed to link audio"));
};

export const unlinkTrackAudio = async (
  trackAudioId: number
): Promise<{ ok: true } | ActionError> => {
  const res = await serverApi.DELETE("/api/track-audios/{id}", {
    params: { path: { id: String(trackAudioId) } },
  });

  return written(
    toActionOutcome(res, "Failed to unlink audio", { ok: true } as const)
  );
};

/** Sets a version's label and note; a blank one is cleared. */
export const editTrackAudio = async (
  trackAudioId: number,
  words: { label: string; note: string }
): Promise<{ ok: true } | ActionError> => {
  const res = await serverApi.PATCH("/api/track-audios/{id}", {
    params: { path: { id: String(trackAudioId) } },
    body: words,
  });

  return written(
    toActionOutcome(res, "Failed to label the version", {
      ok: true,
    } as const)
  );
};

/** Queues the measuring of a version that was not measured when it was added. */
export const analyseTrackAudio = async (
  trackAudioId: number
): Promise<{ jobId: number } | ActionError> => {
  const res = await serverApi.POST("/api/track-audios/{id}/analysis", {
    params: { path: { id: String(trackAudioId) } },
  });

  return written(toActionResult(res, "Failed to start the analysis"));
};

export const setPrimaryTrackAudio = async (
  trackAudioId: number
): Promise<{ ok: true } | ActionError> => {
  const res = await serverApi.PATCH("/api/track-audios/{id}/primary", {
    params: { path: { id: String(trackAudioId) } },
  });

  return written(
    toActionOutcome(res, "Failed to set primary audio", {
      ok: true,
    } as const)
  );
};

export const unpinPrimaryTrackAudio = async (
  trackAudioId: number
): Promise<{ ok: true } | ActionError> => {
  const res = await serverApi.DELETE("/api/track-audios/{id}/primary", {
    params: { path: { id: String(trackAudioId) } },
  });

  return written(
    toActionOutcome(res, "Failed to unpin primary audio", {
      ok: true,
    } as const)
  );
};

export const getCandidateAudios = async (
  trackId: number
): Promise<CandidateAudio[] | ActionError> => {
  const res = await serverApi.GET("/api/tracks/{id}/candidate-audios", {
    params: { path: { id: String(trackId) } },
  });

  return toActionResult(res, "Failed to fetch candidate audio");
};
