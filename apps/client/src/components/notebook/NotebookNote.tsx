"use client";

import { AppLink } from "@/components/navigation/AppLink";
import { NoteEditor, type NoteSource } from "@/components/notebook/NoteEditor";
import { hrefFromParsedRoute, NOTES_HREF } from "@/lib/utils";
import { ChevronLeft } from "@backshelf/icons";
import { StatusChip } from "@workspace/ui/components/status-chip";
import { LABEL } from "@workspace/ui/lib/shell";
import { cn } from "@workspace/ui/lib/utils";

/**
 * A note as the notebook's right pane: a slim header — the way back to the
 * list on a phone, where the list is off screen, any linked track, then the
 * save state and the menu — over the editor.
 */
export function NotebookNote(props: NoteSource) {
  const linkedTrack = "note" in props ? props.note?.track : null;

  return (
    <NoteEditor
      {...props}
      surface={"notebook"}
      layout={({ status, menu, modeSwitch, editor }) => (
        <div
          className={
            "flex min-h-full w-full max-w-full flex-col px-(--gutter) pb-[calc(var(--dock,0px)+var(--keyboard,0px)+var(--accessory-bar,0px))] md:pb-[calc(2.75rem+var(--dock,0px)+var(--keyboard,0px)+var(--accessory-bar,0px))]"
          }
        >
          <div
            className={
              "sticky top-0 z-10 -mx-(--gutter) flex min-h-11 items-center justify-between gap-3 border-b border-rule bg-paper/95 px-(--gutter) pt-[calc(0.5rem+env(safe-area-inset-top))] pb-2 backdrop-blur-sm md:pt-2 [[data-offline]_&]:pt-2"
            }
          >
            <div className={"flex min-w-0 items-center gap-2"}>
              <AppLink
                href={NOTES_HREF}
                className={cn(
                  LABEL,
                  "flex min-h-11 shrink-0 items-center gap-1 text-ink md:hidden"
                )}
              >
                <ChevronLeft className={"size-4"} />
                Notes
              </AppLink>
              {linkedTrack && (
                <StatusChip
                  flag
                  colour={"var(--ink-soft)"}
                  className={"max-w-44 min-w-0 sm:max-w-64"}
                >
                  <AppLink
                    href={hrefFromParsedRoute(
                      { kind: "track", trackId: linkedTrack.id },
                      linkedTrack.projectId
                    )}
                    title={linkedTrack.title}
                    className={
                      "min-w-0 truncate hover:underline coarse:inline-flex coarse:min-h-11 coarse:items-center"
                    }
                  >
                    {linkedTrack.title}
                  </AppLink>
                </StatusChip>
              )}
              {modeSwitch}
            </div>
            <div className={"ml-auto flex min-w-0 items-center gap-2"}>
              {status}
              {menu}
            </div>
          </div>
          {editor}
        </div>
      )}
    />
  );
}
