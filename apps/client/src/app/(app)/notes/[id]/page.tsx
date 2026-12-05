import { NotebookNote } from "@/components/notebook/NotebookNote";
import { parseId } from "@/lib/route-pattern";
import { cachedNote } from "@/lib/server-data";
import { isActionError } from "@workspace/api/lib/action-result";
import type { Metadata } from "next";
import { notFound } from "next/navigation";

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const noteId = parseId((await params).id);
  if (noteId === null) return { title: "Note" };
  const note = await cachedNote(noteId);

  return { title: isActionError(note) ? "Note" : note.title || "Note" };
}

export default async function Page({ params }: Props) {
  const noteId = parseId((await params).id);
  if (noteId === null) notFound();
  const note = await cachedNote(noteId);

  if (isActionError(note)) {
    notFound();
  }

  return <NotebookNote note={note} />;
}
