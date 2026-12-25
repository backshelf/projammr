"use client";

import { editTrackAudio } from "@/actions/track-audios";
import type { WordedVersion } from "@/components/track-audio/version-uploads-context";
import { isActionError } from "@workspace/api/lib/action-result";
import { Button } from "@workspace/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "@workspace/ui/components/dialog";
import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import { Textarea } from "@workspace/ui/components/textarea";
import { type FormEvent, useId, useState } from "react";

/**
 * Gives a version its label and note. Mounted for one version at a time: key it
 * by the version's id, so another one starts from its own words.
 */
export function VersionWordsDialog({
  version,
  open,
  onOpenChange,
  onSaved,
}: {
  version: WordedVersion;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved?: () => void;
}) {
  const labelId = useId();
  const noteId = useId();
  const [label, setLabel] = useState(version.label ?? "");
  const [note, setNote] = useState(version.note ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError(null);
    const result = await editTrackAudio(version.id, { label, note });
    setSaving(false);
    if (isActionError(result)) {
      setError(result.error);
      return;
    }
    onOpenChange(false);
    onSaved?.();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="bg-paper">
        <form onSubmit={save} className="flex flex-col gap-4">
          <DialogTitle>Label v{version.version}</DialogTitle>
          <DialogDescription>
            A few words to tell this version from the others. Only your project
            sees them, never a share link.
          </DialogDescription>
          <div className="grid gap-1.5">
            <Label htmlFor={labelId}>Label</Label>
            <Input
              id={labelId}
              value={label}
              maxLength={80}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Vocal up, radio edit"
              autoFocus
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor={noteId}>Note</Label>
            <Textarea
              id={noteId}
              value={note}
              maxLength={500}
              rows={3}
              onChange={(e) => setNote(e.target.value)}
              placeholder="What changed since the last one"
            />
          </div>
          {error && (
            <p role="alert" className="text-small text-danger">
              {error}
            </p>
          )}
          <DialogFooter showCloseButton>
            <Button type="submit" disabled={saving}>
              {saving ? "Saving…" : "Save"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
