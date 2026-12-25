"use client";

import { patchField, type PatchableEntity } from "@/actions/patch-field";
import { isActionError } from "@workspace/api/lib/action-result";
import {
  useCallback,
  useEffect,
  useOptimistic,
  useRef,
  useState,
  useTransition,
  type FocusEvent,
  type KeyboardEvent,
} from "react";
import { toast } from "sonner";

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
  /** Writes the value in place of the field patch, for a host that holds the
   *  row itself (a table's). Resolves whether it was saved. */
  save?: (value: string | number | boolean | null) => Promise<boolean>;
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
 * input has focus. Leaving the editor saves too, as it does in a table cell:
 * `onBlur` goes on the element that holds the input and its buttons.
 */
export function useInlineEdit({
  entityType,
  entityId,
  fieldName,
  value,
  save,
  prepare = nonEmpty,
}: InlineEditOptions) {
  const [isEditing, setIsEditing] = useState(false);
  const [isPending, startTransition] = useTransition();
  const [optimisticValue, setOptimisticValue] = useOptimistic(value);
  const savingRef = useRef(false);
  // Whether the editor is open, for a blur from the copy still fading out.
  const editingRef = useRef(false);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const [draft, setDraft] = useState(value);
  const [error, setError] = useState<string | null>(null);

  const setOpen = useCallback((open: boolean) => {
    editingRef.current = open;
    setIsEditing(open);
  }, []);

  const begin = useCallback(() => {
    setDraft(optimisticValue);
    setError(null);
    setOpen(true);
  }, [optimisticValue, setOpen]);

  const cancel = useCallback(() => {
    setDraft(value);
    setError(null);
    setOpen(false);
  }, [value, setOpen]);

  const submit = useCallback(() => {
    if (savingRef.current) return Promise.resolve();
    const trimmed = draft.trim();
    if (trimmed === value) {
      setDraft(value);
      setError(null);
      setOpen(false);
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
    setOpen(false);

    // Clicking a link leaves the page as it saves, so by the time a save fails
    // there may be no editor left to say so in.
    const fail = (message: string) => {
      if (!mountedRef.current) {
        toast.error(`"${trimmed}" wasn't saved: ${message}`);
        return;
      }
      setError(message);
      setOpen(true);
    };

    return new Promise<void>((resolve) => {
      startTransition(async () => {
        setOptimisticValue(prepared === CLEAR ? "" : trimmed);
        try {
          const next = prepared === CLEAR ? null : prepared;
          if (save) {
            if (!(await save(next))) fail("Failed to save");
            return;
          }
          const result = await patchField(
            entityType,
            entityId,
            fieldName,
            next
          );
          if (isActionError(result)) {
            fail(result.error);
          }
        } catch {
          fail("Failed to save");
        } finally {
          savingRef.current = false;
          resolve();
        }
      });
    });
  }, [
    draft,
    value,
    save,
    prepare,
    entityType,
    entityId,
    fieldName,
    setOptimisticValue,
    setOpen,
  ]);

  const onBlur = useCallback(
    (event: FocusEvent<HTMLElement>) => {
      if (!editingRef.current) return;
      // Focus moved to the editor's own buttons, or the window lost it.
      if (event.currentTarget.contains(event.relatedTarget)) return;
      if (event.currentTarget.contains(document.activeElement)) return;
      // A draft the field refuses outright (a blank title) goes back to what
      // was saved; one with something wrong in it stays open to say what.
      if (prepare(draft.trim()) === null) cancel();
      else void submit();
    },
    [draft, prepare, cancel, submit]
  );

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
    onBlur,
  };
}
