"use client";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "./alert-dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "./field";
import { Input } from "./input";
import { Spinner } from "./spinner";
import {
  useId,
  useRef,
  useState,
  type ComponentProps,
  type MouseEvent,
  type ReactNode,
} from "react";

export interface ConfirmDeleteDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  confirmLabel?: string;
  /**
   * False where nothing is lost (a move to the trash): the confirm button is
   * then a plain one.
   */
  destructive?: boolean;
  /** Label shown beside the spinner while `onConfirm` is in flight. */
  pendingLabel?: string;
  /**
   * When set, the dialog shows a labelled "Type {confirmText} to confirm"
   * input and keeps Delete disabled until the typed text matches exactly —
   * for an action whose loss is too large to trust to one click, such as
   * deleting a whole project.
   */
  confirmText?: string;
  onConfirm: () => void | Promise<void>;
  /**
   * Where focus goes once the dialog closes; by default the element that had
   * it when the dialog opened. For a confirm whose action takes its own
   * trigger off the page.
   */
  finalFocus?: ComponentProps<typeof AlertDialogContent>["finalFocus"];
  /**
   * What the action asks beyond a yes: a choice the confirm carries out
   * (where the deleted thing's rows go), shown under the description.
   */
  children?: ReactNode;
}

/**
 * Confirmation dialog for a destructive action. Replaces `window.confirm`,
 * which blocks the event loop and cannot be styled. The confirm button is the
 * destructive variant unless `destructive` is false, and stays disabled while `onConfirm` is in
 * flight, or until `confirmText` (when given) is typed exactly.
 */
export function ConfirmDeleteDialog({
  open,
  onOpenChange,
  title,
  description = "This cannot be undone.",
  confirmLabel = "Delete",
  destructive = true,
  pendingLabel,
  confirmText,
  onConfirm,
  finalFocus,
  children,
}: ConfirmDeleteDialogProps) {
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);
  const confirmInputId = useId();
  const mismatchHintId = useId();
  const errorId = useId();

  // A reopened dialog starts from a blank input and no stale error rather
  // than inheriting state from the last time it was open. Adjusting state
  // during render on the `open` transition — rather than in an effect —
  // avoids the extra render an effect-driven reset would cost.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (!open) {
      setTyped("");
      setError(null);
    }
  }

  const textConfirmed = confirmText == null || typed === confirmText;
  const showMismatch =
    confirmText != null && typed.length > 0 && !textConfirmed;
  const confirmDisabled = pending || !textConfirmed;
  const activePendingLabel =
    pendingLabel ??
    (confirmLabel === "Delete" ? "Deleting…" : `${confirmLabel}…`);
  const describedBy =
    [showMismatch && mismatchHintId, error && errorId]
      .filter(Boolean)
      .join(" ") || undefined;

  const confirm = async () => {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPending(true);
    setError(null);
    try {
      await onConfirm();
      onOpenChange(false);
    } catch (err) {
      // Keep the dialog open and surface the failure inline so the user
      // knows why the action did not complete, while preventing unhandled
      // promise rejections from click/hotkey handlers.
      const message =
        err instanceof Error && err.message.trim().length > 0
          ? err.message
          : "Could not complete deletion. Try again.";
      setError(message);
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  };

  return (
    <AlertDialog open={open} onOpenChange={pending ? undefined : onOpenChange}>
      <AlertDialogContent
        finalFocus={finalFocus}
        confirm={confirmDisabled ? undefined : confirm}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        {children}
        {confirmText != null && (
          <Field>
            <FieldLabel
              htmlFor={confirmInputId}
              className="flex-wrap items-baseline gap-x-1.5 gap-y-0.5"
            >
              Type{" "}
              <span className="font-mono tracking-normal text-ink normal-case">
                {confirmText}
              </span>{" "}
              to confirm
            </FieldLabel>
            <Input
              id={confirmInputId}
              value={typed}
              placeholder={confirmText}
              onChange={(e) => {
                setTyped(e.target.value);
                if (error) setError(null);
              }}
              autoComplete="off"
              spellCheck={false}
              disabled={pending}
              aria-invalid={showMismatch || undefined}
              aria-describedby={describedBy}
            />
            {showMismatch && (
              <FieldDescription
                id={mismatchHintId}
                className="text-destructive"
              >
                Must match {confirmText} exactly (case-sensitive).
              </FieldDescription>
            )}
          </Field>
        )}
        {error && <FieldError id={errorId}>{error}</FieldError>}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant={destructive ? "destructive" : "default"}
            disabled={confirmDisabled}
            aria-busy={pending || undefined}
            onClick={(e: MouseEvent) => {
              e.preventDefault();
              void confirm();
            }}
          >
            {pending ? (
              <>
                <Spinner aria-hidden className="size-3.5" />
                {activePendingLabel}
              </>
            ) : (
              confirmLabel
            )}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
