import { EntityPageSkeleton } from "@/components/layout/EntityPageSkeleton";

/** A nested project route (collection, track, session, etc.) while its server data resolves. */
export default function Loading() {
  return <EntityPageSkeleton label="Loading page" />;
}
