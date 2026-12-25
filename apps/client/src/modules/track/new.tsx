import { PAGE } from "@workspace/ui/lib/shell";
import {
  cachedCollectionSummaries,
  cachedCustomFields,
  cachedProject,
} from "@/lib/server-data";
import { getCollection } from "@/actions/collections";
import { getStatuses } from "@/actions/statuses";
import { Breadcrumbs } from "@/components/layout/Breadcrumbs";
import { TrackForm } from "@/components/forms/TrackForm";
import { PageHead } from "@workspace/ui/components/layout/page-head";
import { createBreadcrumbs, hrefFromParsedRoute } from "@/lib/utils";
import { loaded, loadedInProject } from "@/lib/loaded";
import { namingArchived } from "@/lib/archived";
import { ViewerCannotAdd } from "@/components/project/ViewerCannotAdd";
import { roleSatisfies } from "@/lib/roles";
import { isActionError } from "@workspace/api/lib/action-result";
import { ScrollRoot } from "@workspace/ui/components/layout/scroll-root";

export default async function NewTrack({
  projectId,
  collectionId,
  initialTitle,
}: {
  projectId: number;
  collectionId?: number;
  initialTitle?: string;
}) {
  const statuses = getStatuses(projectId);
  const [projectResult, collectionResult, customFields, collections] =
    await Promise.all([
      cachedProject(projectId),
      collectionId ? getCollection(collectionId) : undefined,
      cachedCustomFields(projectId, "track"),
      cachedCollectionSummaries(projectId),
    ]);

  const project = loaded(projectResult);
  if (!roleSatisfies(project.role, "editor")) {
    return <ViewerCannotAdd kind="track" projectId={projectId} />;
  }
  const collection = collectionResult
    ? loadedInProject(collectionResult, projectId)
    : undefined;

  return (
    <ScrollRoot className={PAGE}>
      <PageHead
        crumbs={
          <Breadcrumbs
            crumbs={[
              ...createBreadcrumbs(project, { collection }),
              {
                label: "New track",
                href: hrefFromParsedRoute(
                  { kind: "track-new", collectionId },
                  projectId
                ),
              },
            ]}
          />
        }
        title={"New track"}
        lede={
          collection
            ? `A new track in ${collection.title}.`
            : "A song, with its own sessions, audio and notes."
        }
      />
      <TrackForm
        projectId={projectId}
        projectName={project.name}
        collectionId={collectionId}
        collections={
          isActionError(collections)
            ? []
            : namingArchived(collections).filter(
                (c) => c.archivedAt === null || c.id === collectionId
              )
        }
        statusesProm={statuses}
        initialTitle={initialTitle}
        customFields={customFields}
      />
    </ScrollRoot>
  );
}
