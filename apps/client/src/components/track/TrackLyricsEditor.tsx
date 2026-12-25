"use client";

import { findUnsavedWork } from "@/components/notebook/note-work";
import { NoteEditor } from "@/components/notebook/NoteEditor";
import { DeferredLyricsGate } from "@/components/track/DeferredLyricsGate";
import { LinkNoteAction } from "@/components/track/LinkNoteAction";
import { useProjectRole } from "@/hooks/use-project-role";
import type { NoteDetail } from "@workspace/api/api";
import { Arrive } from "@workspace/ui/components/layout/arrive";
import { CollapsibleSection } from "@workspace/ui/components/layout/collapsible-section";
import { EmptySection } from "@workspace/ui/components/layout/empty-section";
import { useState } from "react";

/**
 * The track's LYRICS section: the linked note, or a draft of one, with the
 * note's save state and menu on the section's own head. The editor decides
 * for itself when a refresh has replaced the note underneath it. Until a
 * note is linked the section waits on the page's add line, offering to
 * write or link one.
 */
export function TrackLyricsEditor({
  trackId,
  note,
  author,
}: {
  trackId: number;
  note: NoteDetail | null;
  /** The note's author, when that is someone other than the viewer. */
  author: string | null;
}) {
  const role = useProjectRole();
  const mayEdit = role?.can("editor") ?? true;

  // Lyrics left here before they could be saved are not an empty section.
  const [leftUnsaved] = useState(
    () => findUnsavedWork({ draft: { trackId } }) !== undefined
  );

  const source = note ? { note } : { draft: { trackId } };

  return (
    <EmptySection
      label={"LYRICS"}
      empty={!note && !leftUnsaved}
      add={mayEdit ? "Lyrics" : undefined}
      addControl={
        mayEdit ? <LinkNoteAction trackId={trackId} collapsed /> : undefined
      }
    >
      <Arrive>
        <NoteEditor
          {...source}
          surface={"track"}
          layout={({ status, menu, editAction, editing, editor }) => (
            <DeferredLyricsGate active={editing}>
              <CollapsibleSection
                label={"LYRICS"}
                prominence={"primary"}
                keepMounted={editing}
                action={
                  <div className={"flex items-center gap-2"}>
                    {author && (
                      <span className={"text-micro text-ink-soft"}>
                        {author}
                      </span>
                    )}
                    {!note && <LinkNoteAction trackId={trackId} />}
                    {editAction}
                    {status}
                    {menu}
                  </div>
                }
              >
                {editor}
              </CollapsibleSection>
            </DeferredLyricsGate>
          )}
        />
      </Arrive>
    </EmptySection>
  );
}
