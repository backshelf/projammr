"use server";

import { fieldWriteBody } from "@/fields/custom-field";
import {
  patchEntity,
  type PatchableEntity,
  type PatchedEntity,
} from "@/lib/patch-entity";
import { written } from "@/lib/write-action";
import type { ActionError } from "@workspace/api/api";

export type PatchFieldValue = string | number | boolean | null | unknown[];

export type { PatchableEntity, PatchedEntity };

/**
 * Writes one field of an entity: a column by its name, or a custom field by its
 * `cf_<id>` key, which travels in the `fields` bag. The field name and value
 * arrive from a generic inline editor, so the body is built dynamically and the
 * typed client's per-route body type is bypassed at this one boundary.
 */
export async function patchField(
  entityType: PatchableEntity,
  entityId: number,
  fieldName: string,
  value: PatchFieldValue
): Promise<PatchedEntity | ActionError> {
  if (typeof fieldName !== "string" || fieldName.length === 0) {
    return { error: "Invalid field name", status: 400 };
  }
  return written(
    patchEntity(entityType, entityId, fieldWriteBody(fieldName, value))
  );
}
