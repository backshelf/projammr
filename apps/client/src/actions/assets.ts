"use server";

import { serverApi } from "@/lib/server-api";
import { written } from "@/lib/write-action";
import {
  toActionOutcome,
  toActionResult,
} from "@workspace/api/lib/action-result";
import type { ActionError, Asset, AssetsPage } from "@workspace/api/api";

const ATTACH_ROUTES = {
  project: "/api/projects/{id}/attachments",
  collection: "/api/collections/{id}/attachments",
  track: "/api/tracks/{id}/attachments",
  session: "/api/sessions/{id}/attachments",
} as const;

const DETACH_ROUTES = {
  project: "/api/projects/{id}/attachments/{assetId}",
  collection: "/api/collections/{id}/attachments/{assetId}",
  track: "/api/tracks/{id}/attachments/{assetId}",
  session: "/api/sessions/{id}/attachments/{assetId}",
} as const;

const isPositiveSafeInt = (value: number): boolean =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0;

export const attachAssetTo = async (
  assetId: number,
  parentKind: "project" | "collection" | "track" | "session",
  parentId: number
): Promise<Asset | ActionError> => {
  if (
    !Object.hasOwn(ATTACH_ROUTES, parentKind) ||
    !isPositiveSafeInt(parentId) ||
    !isPositiveSafeInt(assetId)
  ) {
    return { error: "Invalid attachment target", status: 400 };
  }

  const res = await serverApi.POST(ATTACH_ROUTES[parentKind], {
    params: { path: { id: String(parentId) } },
    body: { assetId },
  });

  return written(toActionResult(res, "Failed to attach asset"));
};

/** Takes a file off one thing, leaving it on everything else it is on. */
export const detachAssetFrom = async (
  assetId: number,
  parentKind: "project" | "collection" | "track" | "session",
  parentId: number
): Promise<{ ok: true } | ActionError> => {
  if (
    !Object.hasOwn(DETACH_ROUTES, parentKind) ||
    !isPositiveSafeInt(parentId) ||
    !isPositiveSafeInt(assetId)
  ) {
    return { error: "Invalid attachment target", status: 400 };
  }

  const res = await serverApi.DELETE(DETACH_ROUTES[parentKind], {
    params: { path: { id: String(parentId), assetId: String(assetId) } },
  });

  return written(
    toActionOutcome(res, "Failed to remove the file", { ok: true } as const)
  );
};

/** One page of a project's files, `page` 1-based; `q` filters by name, `sort`
 *  is `<id|name|size|createdAt>`. */
export async function getAssetsForProject(
  projectId: number,
  query: { page?: number; q?: string; sort?: string }
): Promise<AssetsPage | ActionError> {
  const res = await serverApi.GET("/api/assets/project/{projectId}", {
    params: {
      path: { projectId: String(projectId) },
      query: { page: query.page, q: query.q, sort: query.sort },
    },
  });

  return toActionResult<AssetsPage>(res, "Failed to fetch assets");
}

export async function deleteAsset(
  id: number
): Promise<{ ok: true } | ActionError> {
  const res = await serverApi.DELETE("/api/assets/{id}", {
    params: { path: { id: String(id) } },
  });

  return written(
    toActionOutcome(res, "Failed to delete asset", { ok: true } as const)
  );
}
