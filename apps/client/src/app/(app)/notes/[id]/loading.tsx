import { NotePaneSkeleton } from "@/components/notebook/NotePaneSkeleton";

/** The note editor pane while `cachedNote(noteId)` resolves. */
export default function Loading() {
  return <NotePaneSkeleton label="Loading note" />;
}
