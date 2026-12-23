import { EntityPageSkeleton } from "@/components/layout/EntityPageSkeleton";

/** The project overview while its server data resolves. */
export default function Loading() {
  return <EntityPageSkeleton label="Loading project" showCover />;
}
