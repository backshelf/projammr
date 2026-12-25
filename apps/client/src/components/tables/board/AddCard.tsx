"use client";

import { Plus } from "@backshelf/icons";
import { Button } from "@workspace/ui/components/button";
import { Input } from "@workspace/ui/components/input";
import { type KeyboardEvent, memo, useRef, useState } from "react";

/**
 * A column's "+ Add": a title, entered under the column's name and created
 * with its status. Enter creates and leaves the field ready for the next one;
 * Escape, or leaving it empty, closes it. A title that could not be created
 * stays in the field.
 */
export const AddCard = memo(function AddCard({
  statusId,
  statusName,
  entityLabel,
  onAdd,
}: {
  statusId: number;
  statusName: string;
  entityLabel: string;
  onAdd: (statusId: number, title: string) => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const restoreRef = useRef(false);

  if (!open) {
    return (
      <Button
        ref={(node: HTMLButtonElement | null) => {
          triggerRef.current = node;
          if (node && restoreRef.current) {
            restoreRef.current = false;
            node.focus();
          }
        }}
        type="button"
        variant="ghost"
        size="sm"
        aria-label={`Add ${entityLabel} to ${statusName}`}
        className="justify-start text-ink-soft hover:text-ink coarse:min-h-11"
        onClick={() => setOpen(true)}
      >
        <Plus aria-hidden />
        Add {entityLabel}
      </Button>
    );
  }

  const create = async () => {
    const next = title.trim();
    if (!next || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    try {
      if (await onAdd(statusId, next)) setTitle("");
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter") {
      event.preventDefault();
      void create();
    } else if (event.key === "Escape") {
      event.stopPropagation();
      restoreRef.current = true;
      setTitle("");
      setOpen(false);
    }
  };

  return (
    <Input
      autoFocus
      value={title}
      onChange={(event) => setTitle(event.target.value)}
      onKeyDown={onKeyDown}
      onBlur={() => {
        if (title.trim() === "") setOpen(false);
      }}
      // Read-only rather than disabled, which would drop the focus the next
      // title needs.
      readOnly={saving}
      aria-busy={saving}
      aria-label={`New ${entityLabel} in ${statusName}`}
      placeholder={`Title, then Enter`}
      enterKeyHint="done"
      className="bg-paper coarse:h-11"
    />
  );
});
