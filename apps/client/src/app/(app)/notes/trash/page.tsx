import { ReadErrorState } from "@/components/feedback/ReadErrorState";
import { AppLink } from "@/components/navigation/AppLink";
import { NoteTrash } from "@/components/trash/NoteTrash";
import { noteTrashRows } from "@/components/trash/trash-row";
import { TRASH_DAYS } from "@/entities/deletion-copy";
import { cachedFormatters } from "@/lib/formatters";
import { redirectIfUnauthorized } from "@/lib/loaded";
import { cachedTrashedNotes } from "@/lib/server-data";
import { NOTES_HREF } from "@/lib/utils";
import { ChevronLeft } from "@backshelf/icons";
import { isActionError } from "@workspace/api/lib/action-result";
import { PageHead } from "@workspace/ui/components/layout/page-head";
import { LABEL } from "@workspace/ui/lib/shell";
import { cn } from "@workspace/ui/lib/utils";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Recently deleted",
};

/** The signed-in user's deleted notes, in the notebook's right pane. */
export default async function Page() {
  const [notes, format] = await Promise.all([
    cachedTrashedNotes(),
    cachedFormatters(),
  ]);
  if (isActionError(notes)) redirectIfUnauthorized(notes);

  return (
    <div
      className={
        "flex min-h-full flex-col gap-4 px-(--gutter) pt-[env(safe-area-inset-top)] pb-[calc(2rem+var(--dock,0px))] md:pt-0 [[data-offline]_&]:pt-0"
      }
    >
      <AppLink
        href={NOTES_HREF}
        className={cn(
          LABEL,
          "flex min-h-11 items-center gap-1 self-start text-ink md:hidden"
        )}
      >
        <ChevronLeft className={"size-4"} />
        Notes
      </AppLink>
      <PageHead
        size={"subtitle"}
        title={"Recently deleted"}
        lede={`Only you can see these. Each is kept for ${TRASH_DAYS} days, then goes for good.`}
      />
      {isActionError(notes) ? (
        <ReadErrorState
          title="Couldn't load your deleted notes"
          detail={notes.error}
        />
      ) : (
        <NoteTrash rows={noteTrashRows(notes, format)} />
      )}
    </div>
  );
}
