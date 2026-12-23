"use client";

import { patchField, type PatchableEntity } from "@/actions/patch-field";
import { isActionError } from "@workspace/api/lib/action-result";
import {
  useCallback,
  useOptimistic,
  useRef,
  useState,
  useTransition,
  type KeyboardEvent,
} from "react";

/**
 * Sentinel a `prepare` returns to save an actual `null`, distinct from the
 * bare `null` return that refuses the save and keeps the editor open.
 */
export const CLEAR = Symbol("useInlineEdit.clear");

export type InlineEditOptions = {
  entityType: PatchableEntity;
  entityId: number;
  fieldName: string;
  /** The value the server last reported; the draft starts and resets here. */
  value: string;
  /**
   * Turns the trimmed draft into what gets sent. Returning `null` refuses the
   * save and leaves the editor open, which is how a field says "not blank".
   * Returning `{ error }` surfaces a validation message inline without saving.
   * Return `CLEAR` to save `null` instead.
   */
  prepare?: (
    draft: string
  ) => string | number | boolean | null | typeof CLEAR | { error: string };
};

const nonEmpty = (draft: string) => (draft ? draft : null);

/**
 * The edit state machine the masthead title and the rail properties share: a
 * draft seeded from the server's value, a save that patches one field (the
 * action's own response re-renders the route), and Enter/Escape while the
 * input has focus.
 */
export function useInlineEdit({
  entityType,
  entityId,
  fieldName,
  value,
  prepare = nonEmpty,
}: InlineEditOptions) {
  const [isEditing, setIsEditing] = useState(false);
  const [isPending, startTransition] = useTransition();
  const [optimisticValue, setOptimisticValue] = useOptimistic(value);
  const savingRef = useRef(false);
  const [draft, setDraft] = useState(value);
  const [error, setError] = useState<string | null>(null);

  const begin = useCallback(() => {
    setDraft(optimisticValue);
    setError(null);
    setIsEditing(true);
  }, [optimisticValue]);

  const cancel = useCallback(() => {
    setDraft(value);
    setError(null);
    setIsEditing(false);
  }, [value]);

  const submit = useCallback(() => {
    if (savingRef.current) return Promise.resolve();
    const trimmed = draft.trim();
    if (trimmed === value) {
      setDraft(value);
      setError(null);
      setIsEditing(false);
      return Promise.resolve();
    }
    const prepared = prepare(trimmed);
    if (prepared === null) return Promise.resolve();
    if (
      typeof prepared === "object" &&
      prepared !== null &&
      "error" in prepared
    ) {
      setError(prepared.error);
      return Promise.resolve();
    }

    savingRef.current = true;
    setError(null);
    setIsEditing(false);

    return new Promise<void>((resolve) => {
      startTransition(async () => {
        setOptimisticValue(prepared === CLEAR ? "" : trimmed);
        try {
          const result = await patchField(
            entityType,
            entityId,
            fieldName,
            prepared === CLEAR ? null : prepared
          );
          if (isActionError(result)) {
            setError(result.error);
            setIsEditing(true);
          }
        } catch {
          setError("Failed to save");
          setIsEditing(true);
        } finally {
          savingRef.current = false;
          resolve();
        }
      });
    });
  }, [
    draft,
    value,
    prepare,
    entityType,
    entityId,
    fieldName,
    setOptimisticValue,
  ]);

  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLElement>) => {
      if (event.key === "Enter") {
        event.preventDefault();
        void submit();
      } else if (event.key === "Escape") {
        event.stopPropagation();
        cancel();
      }
    },
    [submit, cancel]
  );

  return {
    isEditing,
    isSaving: isPending,
    optimisticValue,
    draft,
    error,
    setDraft,
    begin,
    cancel,
    submit,
    onKeyDown,
  };
}
