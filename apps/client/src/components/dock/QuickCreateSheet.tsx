"use client";

import { AudioImportProvider } from "@/components/audio-import/AudioImport";
import { useAudioImport } from "@/components/audio-import/audio-import-context";
import {
  BottomSheet,
  SHEET_ROW,
  SheetCancelRow,
} from "@/components/dock/BottomSheet";
import { AppLink } from "@/components/navigation/AppLink";
import { useCurrentRoute } from "@/hooks/use-current-route";
import { holdKeyboard } from "@/lib/hold-keyboard";
import { hrefFromParsedRoute, NEW_NOTE_HREF } from "@/lib/utils";
import {
  Disc,
  FileMusic,
  Music,
  Notebook,
  Plus,
  Upload,
} from "@backshelf/icons";
import { SheetClose } from "@workspace/ui/components/sheet";

/**
 * Phone top-strip "+" menu: uploads audio, or creates a track, collection, or
 * session, in the active project (when the member can edit it), or a personal
 * note anywhere. Audio uploaded from a track's page is offered to that track
 * as a version, and from a collection's page goes in that collection.
 */
export function QuickCreateSheet({
  projectId,
  canEdit,
}: {
  projectId: number | null;
  canEdit: boolean;
}) {
  const current = useCurrentRoute();
  if (projectId === null || !canEdit) {
    return <CreateSheet projectId={projectId} canEdit={canEdit} />;
  }
  const route = current?.projectId === projectId ? current.route : null;
  return (
    // Around the sheet rather than in it: choosing a row closes the sheet, and
    // the picker and the review have to outlive it.
    <AudioImportProvider
      projectId={projectId}
      canImport
      pageDrop={false}
      trackId={route?.kind === "track" ? route.trackId : undefined}
      collectionId={
        route?.kind === "collection" ? route.collectionId : undefined
      }
    >
      <CreateSheet
        projectId={projectId}
        canEdit
        // A new track made from inside a collection starts with it chosen; the
        // form offers to change it or leave it out.
        collectionId={
          route && "collectionId" in route ? route.collectionId : undefined
        }
      />
    </AudioImportProvider>
  );
}

function CreateSheet({
  projectId,
  canEdit,
  collectionId,
}: {
  projectId: number | null;
  canEdit: boolean;
  collectionId?: number;
}) {
  const audioImport = useAudioImport();
  return (
    <BottomSheet
      title={"Quick create"}
      trigger={
        <button
          type={"button"}
          className={
            "flex size-11 shrink-0 items-center justify-center text-ink-soft hover:text-ink"
          }
          aria-label={"Quick create"}
        >
          <Plus className={"size-5"} />
        </button>
      }
    >
      {projectId != null && canEdit && (
        <>
          {audioImport && (
            <SheetClose className={SHEET_ROW} onClick={audioImport.openPicker}>
              <Upload className={"size-5 shrink-0 text-ink-soft"} />
              Upload Audio
            </SheetClose>
          )}
          <SheetClose asChild nativeButton={false}>
            <AppLink
              href={hrefFromParsedRoute(
                { kind: "track-new", collectionId },
                projectId
              )}
              className={SHEET_ROW}
            >
              <Music className={"size-5 shrink-0 text-ink-soft"} />
              New Track
            </AppLink>
          </SheetClose>
          <SheetClose asChild nativeButton={false}>
            <AppLink
              href={hrefFromParsedRoute({ kind: "collection-new" }, projectId)}
              className={SHEET_ROW}
            >
              <FileMusic className={"size-5 shrink-0 text-ink-soft"} />
              New Collection
            </AppLink>
          </SheetClose>
          <SheetClose asChild nativeButton={false}>
            <AppLink
              href={hrefFromParsedRoute({ kind: "session-new" }, projectId)}
              className={SHEET_ROW}
            >
              <Disc className={"size-5 shrink-0 text-ink-soft"} />
              New Session
            </AppLink>
          </SheetClose>
        </>
      )}
      <SheetClose asChild nativeButton={false}>
        <AppLink
          href={NEW_NOTE_HREF}
          onClick={holdKeyboard}
          className={SHEET_ROW}
        >
          <Notebook className={"size-5 shrink-0 text-ink-soft"} />
          New Note
        </AppLink>
      </SheetClose>
      <SheetCancelRow />
    </BottomSheet>
  );
}
