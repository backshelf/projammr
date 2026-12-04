"use server";

import {
  patchEntity,
  type PatchableEntity,
  type PatchedEntity,
} from "@/lib/patch-entity";
import type { ActionError } from "@workspace/api/api";

/**
 * Every rich-text field is `jsonb`, so the editor's serialized string is
 * parsed back into a value before it's sent — sending the string itself
 * would nest it as a JSON-encoded string inside the column instead of
 * storing the parsed document.
 */
export const saveRichText = async (
  entityType: PatchableEntity,
  entityId: number,
  fieldName: string,
  content: string
): Promise<PatchedEntity | ActionError> => {
  if (typeof fieldName !== "string" || fieldName.length === 0) {
    return { error: "Invalid field name", status: 400 };
  }
  if (typeof content !== "string") {
    return { error: "Invalid rich-text content", status: 400 };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return { error: "Invalid rich-text content", status: 400 };
  }
  return patchEntity(entityType, entityId, {
    [fieldName]: parsed,
  });
};
