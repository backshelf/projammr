import { TopStrip, TopStripFallback } from "@/components/dock/TopStrip";
import { NoteList } from "@/components/notebook/NoteList";
import { NotebookShell } from "@/components/notebook/NotebookShell";
import { cachedMyNotes } from "@/lib/server-data";
import { getCachedSession } from "@/lib/session";
import { LyricsProvider } from "@/components/editing/LyricsProvider";
import { isActionError } from "@workspace/api/lib/action-result";
import { redirect } from "next/navigation";
import { Suspense, type ReactNode } from "react";

export default async function NotesLayout({
  children,
}: {
  children: ReactNode;
}) {
  const sessionPromise = getCachedSession();
  const notesPromise = cachedMyNotes();
  // Prevent unhandled rejections if the signed-out redirect exits before awaiting notes.
  notesPromise.catch(() => {});

  const session = await sessionPromise;

  if (session.kind === "signed-out") {
    redirect("/");
  }

  const notes = await notesPromise;

  return (
    <LyricsProvider>
      <NotebookShell
        summaries={isActionError(notes) ? [] : notes}
        topStrip={
          <Suspense fallback={<TopStripFallback />}>
            <TopStrip />
          </Suspense>
        }
        list={<NoteList />}
      >
        {children}
      </NotebookShell>
    </LyricsProvider>
  );
}
