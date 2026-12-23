import { NotePaneSkeleton } from "@/components/notebook/NotePaneSkeleton";

/** The notebook pane while the index route resolves. */
export default function Loading() {
  return <NotePaneSkeleton label="Loading notebook" />;
}
