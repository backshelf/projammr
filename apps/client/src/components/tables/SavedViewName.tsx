"use client";

import { Input } from "@workspace/ui/components/input";
import { useRef, useState } from "react";

/**
 * A saved view's name as an input, in its row's place. Enter or leaving it
 * saves, Escape puts the name back; a name the server refused stays to be
 * corrected.
 */
export function SavedViewName({
  name,
  onSave,
  onEnd,
}: {
  name: string;
  onSave: (name: string) => Promise<boolean>;
  onEnd: () => void;
}) {
  const [draft, setDraft] = useState(name);
  const [saving, setSaving] = useState(false);
  const doneRef = useRef(false);

  const end = () => {
    doneRef.current = true;
    onEnd();
  };

  const submit = async () => {
    if (doneRef.current) return;
    const next = draft.trim();
    if (!next || next === name) return end();
    doneRef.current = true;
    setSaving(true);
    const saved = await onSave(next);
    setSaving(false);
    doneRef.current = false;
    if (saved) end();
  };

  return (
    <Input
      autoFocus
      onFocus={(event) => event.target.select()}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => void submit()}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Enter") {
          event.preventDefault();
          void submit();
        } else if (event.key === "Escape") {
          // The menu or sheet around it closes on Escape; here it only ends
          // the rename.
          event.preventDefault();
          event.stopPropagation();
          end();
        }
      }}
      readOnly={saving}
      aria-busy={saving}
      aria-label={`New name for ${name}`}
      className="h-7 min-w-0 flex-1 md:text-small coarse:h-11"
    />
  );
}
