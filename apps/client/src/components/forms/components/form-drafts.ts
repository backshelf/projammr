import { isBlankStoredDocument } from "@workspace/ui/lib/block-document";
import type { FieldValues } from "react-hook-form";

/**
 * What a half-filled create form held when it was left, by the form's key, so
 * coming back to it finds it as it was. It lives as long as the page does: a
 * reload, which is also how signing out ends, starts every form empty.
 * Written only from the browser, so the server never holds one.
 */
const drafts = new Map<string, FieldValues>();

const isBlank = (value: unknown) =>
  value === undefined ||
  value === null ||
  value === "" ||
  // The block editor hands back an empty document where the form had "".
  (typeof value === "string" &&
    value.startsWith("[") &&
    isBlankStoredDocument(value));

const same = (a: unknown, b: unknown): boolean =>
  (isBlank(a) && isBlank(b)) || JSON.stringify(a) === JSON.stringify(b);

export const formDraft = (key: string): FieldValues | undefined =>
  drafts.get(key);

/** Keeps `values` under `key`, or nothing when they are the form's own start. */
export function keepFormDraft(
  key: string,
  values: FieldValues,
  start: FieldValues
): void {
  const untouched = Object.keys(values).every((name) =>
    same(values[name], start[name])
  );
  if (untouched) drafts.delete(key);
  else drafts.set(key, structuredClone(values));
}

export function dropFormDraft(key: string): void {
  drafts.delete(key);
}
