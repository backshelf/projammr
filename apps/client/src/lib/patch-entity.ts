import "server-only";

import type { ApiClient } from "@workspace/api/lib/authed-client";
import { ENTITY_API } from "@/entities/api";
import { serverApi } from "@/lib/server-api";
import type { ActionError, EntityKind } from "@workspace/api/api";

export type PatchableEntity = EntityKind;

/**
 * The patched row as the API echoes it back. The four routes return different
 * entities and the field being written is only known at runtime, so callers
 * that need a specific field read it from a typed refetch instead.
 */
export type PatchedEntity = Record<string, unknown>;

/**
 * Shared server-only patch helper behind `patchField` and `saveRichText`.
 * Kept out of `"use server"` modules so it is not exposed as an arbitrary-body
 * RPC endpoint, and guarded with an own-property check so a malformed runtime
 * `entityType` (including prototype keys like `"constructor"`) returns a clean
 * `ActionError` instead of throwing.
 */
export async function patchEntity(
  entityType: PatchableEntity,
  entityId: number,
  body: Record<string, unknown>
): Promise<PatchedEntity | ActionError> {
  if (
    typeof entityType !== "string" ||
    !Object.hasOwn(ENTITY_API, entityType)
  ) {
    return { error: "Invalid entity type", status: 400 };
  }
  if (!Number.isSafeInteger(entityId) || entityId <= 0) {
    return { error: "Invalid entity id", status: 400 };
  }
  return (
    ENTITY_API[entityType].patch as (
      api: ApiClient,
      id: number,
      body: Record<string, unknown>
    ) => Promise<PatchedEntity | ActionError>
  )(serverApi, entityId, body);
}
