import { cn } from "@workspace/ui/lib/utils";
import { BODY, CANVAS, MASTHEAD_AREA } from "@/components/layout/shell";
import {
  cachedCollectionSummaries,
  cachedCustomFields,
  cachedLabels,
  cachedPriorityLevels,
  cachedProject,
  cachedProjectToday,
  cachedStatuses,
} from "@/lib/server-data";
import type { getLabels } from "@/actions/labels";
import { getMyMachines } from "@/actions/machines";
import { getProjectMembers } from "@/actions/members";
import {
  getCollectionsPageForProject,
  type getCollectionSummaries,
  getProjectHeatmap,
  getProjectPlugins,
  getSessionDaws,
} from "@/actions/projects";
import { getSessionsPageForProject } from "@/actions/sessions";
import type { getStatuses } from "@/actions/statuses";
import { getTracksPageForProject } from "@/actions/tracks";
import { ActivityFeed } from "@/components/activity/ActivityFeed";
import { ArtProvider } from "@/components/art/ArtProvider";
import { JobsSection } from "@/components/project-home/JobsSection";
import { NewSection } from "@/components/project-home/NewSection";
import {
  isProjectEmpty,
  ProjectQuickstart,
} from "@/components/project-home/ProjectQuickstart";
import { QuietSection } from "@/components/project-home/QuietSection";
import { TodayReadout } from "@/components/project-home/TodayReadout";
import type { InitialHeatmap } from "@/components/project-home/WeekStrip";
import { UnassignedSetsSection } from "@/components/project-home/UnassignedSetsSection";
import { AttachmentList } from "@/components/attachments/AttachmentList";
import { Breadcrumbs } from "@/components/layout/Breadcrumbs";
import { EntityBoard } from "@/components/tables/EntityBoard";
import { EntityTable } from "@/components/tables/EntityTable";
import CommentSection from "@/components/comments/CommentSection";
import Description from "@/components/editing/Description";
import { PluginInventory } from "@/components/project/PluginInventory";
import { SamplesInventory } from "@/components/project/SamplesInventory";
import { ImageUploader } from "@/components/uploads/ImageUploader";
import InlineTitleEditor from "@/components/editing/InlineTitleEditor";
import { LinkFormDialog } from "@/components/project/LinkFormDialog";
import LinkItems from "@/components/project/LinkItems";
import { TableSkeleton } from "@/components/tables/TableSkeleton";
import { ViewSwitcher } from "@/components/tables/ViewSwitcher";
import { Masthead } from "@/components/masthead/Masthead";
import { MetadataItem } from "@workspace/ui/components/layout/metadata-item";
import { ProjectRailCounts } from "@/components/project/ProjectRailCounts";
import { ProjectByline } from "@/components/project/ProjectStats";
import RightSideBlur, {
  RailCollapseButton,
} from "@/components/layout/RightSideBlur";
import { AppLink } from "@/components/navigation/AppLink";
import {
  RailBlock,
  RailIdentity,
  RailLabel,
} from "@workspace/ui/components/layout/rail";
import {
  AddLine,
  EmptySection,
  SectionAdd,
  SectionFold,
} from "@workspace/ui/components/layout/empty-section";
import { SectionHead } from "@workspace/ui/components/layout/section-head";
import { isBlankStoredDocument } from "@workspace/ui/lib/block-document";
import { WorkHeatmap } from "@/components/work-heatmap/WorkHeatmap";
import { hasSaves, yearHeatmapQuery } from "@/lib/heatmap-range";
import type { TableSearchParams } from "@/lib/table-params";
import { cachedFormatters } from "@/lib/formatters";
import { cachedPolicies } from "@/lib/policies/server";
import { cachedEffectiveSettings } from "@/lib/settings/server";
import { settingsHref } from "@/lib/settings/href";
import { PageSections } from "@/components/layout/PageSections";
import { createBreadcrumbs, hrefFromParsedRoute } from "@/lib/utils";
import { pluralizeCount } from "@workspace/session-diff/format";
import { Plus } from "@backshelf/icons";
import type { Link as LinkType } from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";
import { loaded } from "@/lib/loaded";
import { Button } from "@workspace/ui/components/button";
import { type ReactNode, Suspense } from "react";
import { Arrive } from "@workspace/ui/components/layout/arrive";

export default async function ProjectPage({
  projectId,
  query = {},
  library: libraryParam,
}: {
  projectId: number;
  query?: TableSearchParams;
  /** The URL's say on the samples section's Library toggle, if any. */
  library?: boolean;
}) {
  const [projectResult, format, { shell }, settings] = await Promise.all([
    cachedProject(projectId),
    cachedFormatters(projectId),
    cachedPolicies(projectId),
    cachedEffectiveSettings(projectId),
  ]);
  const library = libraryParam ?? shell.inventoryDefaults.samples.library;

  const project = loaded(projectResult);

  const view = query.view === "board" ? "board" : "list";

  // The byline, the collections table and the members rail all fetch behind
  // their own boundaries, so the masthead paints without waiting on them.
  const statusesPromise = cachedStatuses(projectId);
  // The rail counts every collection in the project, which the paginated table
  // feed deliberately does not.
  const collectionsPromise = cachedCollectionSummaries(projectId);
  const labelsPromise = cachedLabels(projectId);
  const collectionsPagePromise =
    view === "board"
      ? undefined
      : getCollectionsPageForProject(projectId, {
          pageSize: settings.values["tables.rowsPerLoad"],
        });
  // Only the total matters here; a single row is enough to carry it.
  const sessionCountPromise = getSessionsPageForProject(projectId, {
    pageSize: 1,
  });
  const trackCountPromise = getTracksPageForProject(projectId, { pageSize: 1 });
  const archivedTrackCountPromise = getTracksPageForProject(projectId, {
    pageSize: 1,
    archived: "only",
  });
  const isEmptyPromise = Promise.all([
    collectionsPromise,
    trackCountPromise,
    archivedTrackCountPromise,
    sessionCountPromise,
  ]).then(([collections, tracks, archivedTracks, sessions]) =>
    isProjectEmpty({ collections, tracks, archivedTracks, sessions })
  );
  // One read feeds the readout, the NEW block, GONE QUIET and the sidebar.
  const todayPromise = cachedProjectToday(projectId);
  // One year-window heatmap read feeds both the masthead WeekStrip and the
  // WORK section below so neither re-fetches on initial hydration.
  const heatmapQuery = yearHeatmapQuery(format.timeZone);
  const heatmapPromise = getProjectHeatmap(projectId, heatmapQuery).then(
    (result) =>
      isActionError(result) ? null : { days: result, query: heatmapQuery }
  );

  const createdAt = new Date(project.createdAt);
  const updatedAt = new Date(project.updatedAt);
  const canEdit = project.role !== "viewer";
  const links = (project.links as LinkType[]) || [];

  const collectionsAction = (
    <div className={"flex items-center gap-2"}>
      <ViewSwitcher current={view} />
      {canEdit && (
        <Button
          variant="ghost"
          size="icon-sm"
          className="text-ink-soft"
          asChild
        >
          <AppLink
            href={hrefFromParsedRoute({ kind: "collection-new" }, projectId)}
            aria-label="New collection"
          >
            <Plus size={14} />
          </AppLink>
        </Button>
      )}
    </div>
  );

  return (
    <ArtProvider
      artwork={project.artwork}
      className={cn(CANVAS, "h-full w-full max-w-full overflow-y-auto")}
    >
      <Masthead
        className={MASTHEAD_AREA}
        hasRail
        cover={
          <ImageUploader
            kind={"project"}
            parentId={projectId}
            currentImage={project.image}
            variant="sleeve"
          />
        }
        crumbs={<Breadcrumbs crumbs={createBreadcrumbs(project)} />}
        eyebrow={"Project"}
        title={
          <InlineTitleEditor
            value={project.name}
            entityType="project"
            entityId={projectId}
            fieldName="name"
          />
        }
        byline={
          <Suspense fallback={null}>
            <ProjectBylineSection
              collectionsPromise={collectionsPromise}
              trackCountPromise={trackCountPromise}
              archivedTrackCountPromise={archivedTrackCountPromise}
              sessionCountPromise={sessionCountPromise}
            />
          </Suspense>
        }
      >
        <Suspense fallback={null}>
          <ProjectMastheadReadout
            projectId={projectId}
            today={todayPromise}
            initialHeatmap={heatmapPromise}
            canEdit={canEdit}
            isEmptyPromise={isEmptyPromise}
          />
        </Suspense>
      </Masthead>
      <div className={BODY}>
        <SectionFold>
          <Suspense fallback={null}>
            <ProjectQuickstartSection
              projectId={projectId}
              canEdit={canEdit}
              isEmptyPromise={isEmptyPromise}
            />
          </Suspense>
          <PageSections
            order={shell.projectHomeSections}
            sections={{
              new: (
                <Suspense fallback={null}>
                  <NewSection
                    projectId={projectId}
                    today={todayPromise}
                    canEdit={canEdit}
                  />
                </Suspense>
              ),
              "unassigned-sets": (
                <Suspense fallback={null}>
                  <UnassignedSetsSection
                    projectId={projectId}
                    today={todayPromise}
                    canEdit={canEdit}
                  />
                </Suspense>
              ),
              quiet: (
                <Suspense fallback={null}>
                  <QuietSection projectId={projectId} today={todayPromise} />
                </Suspense>
              ),
              jobs: <JobsSection />,
              overview: (
                <EmptySection
                  label={"DESCRIPTION"}
                  empty={isBlankStoredDocument(project.description)}
                  add={canEdit ? "Description" : undefined}
                >
                  <section className={"min-w-0 wrap-anywhere"}>
                    <Description
                      entityType="project"
                      entityId={project.id}
                      fieldName="description"
                      text={
                        project.description
                          ? JSON.stringify(project.description)
                          : ""
                      }
                      label="DESCRIPTION"
                    />
                  </section>
                </EmptySection>
              ),
              collections: (
                <Suspense
                  fallback={
                    <section>
                      <SectionHead action={collectionsAction}>
                        COLLECTIONS
                      </SectionHead>
                      <TableSkeleton />
                    </section>
                  }
                >
                  <ProjectCollectionsSection
                    projectId={projectId}
                    view={view}
                    query={query}
                    canEdit={canEdit}
                    action={collectionsAction}
                    collectionsPromise={collectionsPromise}
                    pagePromise={collectionsPagePromise}
                    statusesPromise={statusesPromise}
                    labelsPromise={labelsPromise}
                  />
                </Suspense>
              ),
              plugins: (
                <Suspense fallback={null}>
                  <PluginInventorySection
                    projectId={projectId}
                    sessionCountPromise={sessionCountPromise}
                  />
                </Suspense>
              ),
              samples: (
                <Suspense fallback={null}>
                  <SamplesInventorySection
                    projectId={projectId}
                    library={library}
                  />
                </Suspense>
              ),
              heatmap: (
                <Suspense fallback={null}>
                  <WorkHeatmapSection
                    projectId={projectId}
                    collectionsPromise={collectionsPromise}
                    labelsPromise={labelsPromise}
                    heatmapPromise={heatmapPromise}
                  />
                </Suspense>
              ),
              links: (
                <EmptySection
                  label={"LINKS"}
                  empty={links.length === 0}
                  addControl={
                    canEdit ? (
                      <LinkFormDialog projectId={projectId} links={links}>
                        <SectionAdd>Link</SectionAdd>
                      </LinkFormDialog>
                    ) : undefined
                  }
                >
                  <section>
                    <SectionHead
                      action={
                        canEdit ? (
                          <LinkFormDialog projectId={projectId} links={links}>
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              className="text-ink-soft"
                              aria-label="Add link"
                            >
                              <Plus size={14} />
                            </Button>
                          </LinkFormDialog>
                        ) : undefined
                      }
                    >
                      LINKS
                    </SectionHead>
                    <LinkItems
                      links={links}
                      projectId={projectId}
                      canEdit={canEdit}
                    />
                  </section>
                </EmptySection>
              ),
              attachments: (
                <EmptySection
                  label={"ATTACHMENTS"}
                  empty={project.attachments.length === 0}
                  add={canEdit ? "Attachment" : undefined}
                >
                  <section>
                    <SectionHead>ATTACHMENTS</SectionHead>
                    <AttachmentList
                      attachments={project.attachments}
                      attachTo={"project"}
                      parentId={projectId}
                    />
                  </section>
                </EmptySection>
              ),
              comments: (
                <Suspense fallback={null}>
                  <CommentSection entityType="project" entityId={projectId} />
                </Suspense>
              ),
              add: <AddLine label={"Add to this project"} />,
              activity: (
                <Suspense fallback={null}>
                  <ActivityFeed projectId={projectId} />
                </Suspense>
              ),
            }}
          />
        </SectionFold>
      </div>
      <RightSideBlur
        more={
          <>
            <RailBlock>
              <RailLabel>LINKS</RailLabel>
              <MetadataItem>
                {pluralizeCount(links.length, "link")}
              </MetadataItem>
            </RailBlock>
            <RailBlock>
              <RailLabel>MEMBERS</RailLabel>
              <Suspense fallback={<MetadataItem />}>
                <ProjectMembers projectId={projectId} />
              </Suspense>
            </RailBlock>
            <RailBlock rows>
              <div>
                <RailLabel>CREATED</RailLabel>
                <MetadataItem>{format.dateTime(createdAt)}</MetadataItem>
              </div>
              <div>
                <RailLabel>UPDATED</RailLabel>
                <MetadataItem>{format.dateTime(updatedAt)}</MetadataItem>
              </div>
            </RailBlock>
          </>
        }
      >
        <Suspense
          fallback={
            <RailIdentity
              title={project.name}
              action={<RailCollapseButton />}
            />
          }
        >
          <ProjectRailCounts
            projectId={projectId}
            name={project.name}
            action={<RailCollapseButton />}
            collectionsPromise={collectionsPromise}
            trackCountPromise={trackCountPromise}
          />
        </Suspense>
        {canEdit && (
          <Suspense fallback={null}>
            <ProjectStudioRailBlock
              projectId={projectId}
              sessionCountPromise={sessionCountPromise}
              todayPromise={todayPromise}
            />
          </Suspense>
        )}
      </RightSideBlur>
    </ArtProvider>
  );
}

async function ProjectMastheadReadout({
  projectId,
  today,
  initialHeatmap,
  canEdit,
  isEmptyPromise,
}: {
  projectId: number;
  today: ReturnType<typeof cachedProjectToday>;
  initialHeatmap: InitialHeatmap;
  canEdit: boolean;
  isEmptyPromise: Promise<boolean>;
}) {
  const empty = await isEmptyPromise;

  return (
    <TodayReadout
      projectId={projectId}
      today={today}
      initialHeatmap={initialHeatmap}
      canEdit={canEdit}
      empty={empty}
    />
  );
}

async function ProjectQuickstartSection({
  projectId,
  canEdit,
  isEmptyPromise,
}: {
  projectId: number;
  canEdit: boolean;
  isEmptyPromise: Promise<boolean>;
}) {
  if (!(await isEmptyPromise)) return null;

  const machinesResult = canEdit ? await getMyMachines() : null;
  const machines =
    machinesResult && !isActionError(machinesResult)
      ? machinesResult.machines
      : [];

  return (
    <Arrive>
      <ProjectQuickstart
        projectId={projectId}
        canEdit={canEdit}
        machines={machines}
      />
    </Arrive>
  );
}

async function ProjectBylineSection({
  collectionsPromise,
  trackCountPromise,
  archivedTrackCountPromise,
  sessionCountPromise,
}: {
  collectionsPromise: ReturnType<typeof getCollectionSummaries>;
  trackCountPromise: ReturnType<typeof getTracksPageForProject>;
  archivedTrackCountPromise: ReturnType<typeof getTracksPageForProject>;
  sessionCountPromise: ReturnType<typeof getSessionsPageForProject>;
}) {
  const [tracksPage, archivedPage, sessionsPage] = await Promise.all([
    trackCountPromise,
    archivedTrackCountPromise,
    sessionCountPromise,
  ]);

  return (
    <Arrive>
      <ProjectByline
        collectionsPromise={collectionsPromise}
        trackCount={isActionError(tracksPage) ? 0 : tracksPage.rowCount}
        archivedTrackCount={
          isActionError(archivedPage) ? 0 : archivedPage.rowCount
        }
        sessionCount={isActionError(sessionsPage) ? 0 : sessionsPage.rowCount}
      />
    </Arrive>
  );
}

async function ProjectCollectionsSection({
  projectId,
  view,
  query,
  canEdit,
  action,
  collectionsPromise,
  pagePromise,
  statusesPromise,
  labelsPromise,
}: {
  projectId: number;
  view: "list" | "board";
  query: TableSearchParams;
  canEdit: boolean;
  action: ReactNode;
  collectionsPromise: ReturnType<typeof getCollectionSummaries>;
  pagePromise: ReturnType<typeof getCollectionsPageForProject> | undefined;
  statusesPromise: ReturnType<typeof getStatuses>;
  labelsPromise: ReturnType<typeof getLabels>;
}) {
  const collections = await collectionsPromise;

  return (
    <EmptySection
      label={"COLLECTIONS"}
      empty={!isActionError(collections) && collections.length === 0}
      add={canEdit ? "Collection" : undefined}
    >
      <Arrive>
        <section>
          <SectionHead action={action}>COLLECTIONS</SectionHead>
          <Suspense fallback={<TableSkeleton />}>
            <Arrive>
              {view === "board" || !pagePromise ? (
                <ProjectCollectionsBoard
                  projectId={projectId}
                  statusesPromise={statusesPromise}
                  query={query}
                />
              ) : (
                <ProjectCollectionsTable
                  projectId={projectId}
                  pagePromise={pagePromise}
                  statusesPromise={statusesPromise}
                  labelsPromise={labelsPromise}
                />
              )}
            </Arrive>
          </Suspense>
        </section>
      </Arrive>
    </EmptySection>
  );
}

async function ProjectCollectionsTable({
  projectId,
  pagePromise,
  statusesPromise,
  labelsPromise,
}: {
  projectId: number;
  pagePromise: ReturnType<typeof getCollectionsPageForProject>;
  statusesPromise: ReturnType<typeof getStatuses>;
  labelsPromise: ReturnType<typeof getLabels>;
}) {
  const [pageResult, statusesResult, labelsResult, levelsResult, customFields] =
    await Promise.all([
      pagePromise,
      statusesPromise,
      labelsPromise,
      cachedPriorityLevels(projectId),
      cachedCustomFields(projectId, "collection"),
    ]);

  const collectionsPage = isActionError(pageResult) ? null : pageResult;

  return (
    <EntityTable
      kind="collection"
      rows={collectionsPage?.rows ?? []}
      rowCount={collectionsPage?.rowCount ?? 0}
      pageSize={collectionsPage?.pageSize}
      facets={collectionsPage?.facets}
      groups={collectionsPage?.groups}
      projectId={projectId}
      statuses={isActionError(statusesResult) ? [] : statusesResult}
      projectLabels={isActionError(labelsResult) ? [] : labelsResult}
      priorityLevels={isActionError(levelsResult) ? [] : levelsResult}
      customFields={customFields}
      embedded
      scope={{}}
    />
  );
}

async function WorkHeatmapSection({
  projectId,
  collectionsPromise,
  labelsPromise,
  heatmapPromise,
}: {
  projectId: number;
  collectionsPromise: ReturnType<typeof getCollectionSummaries>;
  labelsPromise: ReturnType<typeof getLabels>;
  heatmapPromise: Promise<{
    days: import("@workspace/api/api").HeatmapDay[];
    query: { from: number; to: number; tz: string };
  } | null>;
}) {
  const [collectionsResult, labelsResult, heatmap, dawsResult] =
    await Promise.all([
      collectionsPromise,
      labelsPromise,
      heatmapPromise,
      getSessionDaws(projectId),
    ]);

  // A grid with no saves on it says nothing, so the section is left out.
  if (!heatmap || !hasSaves(heatmap.days)) return null;

  return (
    <Arrive>
      <section>
        <WorkHeatmap
          projectId={projectId}
          collections={
            isActionError(collectionsResult) ? [] : collectionsResult
          }
          labels={isActionError(labelsResult) ? [] : labelsResult}
          daws={isActionError(dawsResult) ? [] : dawsResult}
          initialDays={heatmap.days}
          initialQuery={heatmap.query}
        />
      </section>
    </Arrive>
  );
}

async function PluginInventorySection({
  projectId,
  sessionCountPromise,
}: {
  projectId: number;
  sessionCountPromise: ReturnType<typeof getSessionsPageForProject>;
}) {
  const [pluginsResult, sessionsResult] = await Promise.all([
    getProjectPlugins(projectId),
    sessionCountPromise,
  ]);

  return (
    <Arrive>
      <PluginInventory
        projectId={projectId}
        plugins={isActionError(pluginsResult) ? [] : pluginsResult}
        sessionCount={
          isActionError(sessionsResult) ? 0 : sessionsResult.rowCount
        }
      />
    </Arrive>
  );
}

async function SamplesInventorySection({
  projectId,
  library,
}: {
  projectId: number;
  library: boolean;
}) {
  return (
    <Arrive>
      <SamplesInventory projectId={projectId} library={library} />
    </Arrive>
  );
}

async function ProjectCollectionsBoard({
  projectId,
  statusesPromise,
  query,
}: {
  projectId: number;
  statusesPromise: ReturnType<typeof getStatuses>;
  query: TableSearchParams;
}) {
  const statusesResult = await statusesPromise;

  return (
    <EntityBoard
      kind="collection"
      projectId={projectId}
      statuses={isActionError(statusesResult) ? [] : statusesResult}
      filters={{ q: query.q }}
    />
  );
}

async function ProjectStudioRailBlock({
  projectId,
  sessionCountPromise,
  todayPromise,
}: {
  projectId: number;
  sessionCountPromise: ReturnType<typeof getSessionsPageForProject>;
  todayPromise: ReturnType<typeof cachedProjectToday>;
}) {
  const [sessionsResult, todayResult] = await Promise.all([
    sessionCountPromise,
    todayPromise,
  ]);
  const sessionCount = isActionError(sessionsResult)
    ? 0
    : sessionsResult.rowCount;
  const unassignedCount = isActionError(todayResult)
    ? 0
    : todayResult.unassignedSets.total;

  return (
    <RailBlock>
      <RailLabel>STUDIO</RailLabel>
      <div className="flex flex-col gap-1 text-small">
        <AppLink
          href={hrefFromParsedRoute({ kind: "session-all" }, projectId)}
          className="text-ink-soft motion-ink hover:text-ink coarse:inline-flex coarse:min-h-11 coarse:items-center"
        >
          {pluralizeCount(sessionCount, "DAW set")}
          {unassignedCount > 0 ? ` · ${unassignedCount} unassigned` : ""}
        </AppLink>
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-micro text-ink-soft coarse:gap-x-3.5 coarse:gap-y-0">
          <AppLink
            href={hrefFromParsedRoute({ kind: "plugins" }, projectId)}
            className="motion-ink hover:text-ink coarse:inline-flex coarse:min-h-11 coarse:items-center"
          >
            Plugins
          </AppLink>
          <AppLink
            href={hrefFromParsedRoute({ kind: "samples" }, projectId)}
            className="motion-ink hover:text-ink coarse:inline-flex coarse:min-h-11 coarse:items-center"
          >
            Samples
          </AppLink>
          <AppLink
            href={`${settingsHref({
              section: "project",
              projectId,
              group: "assets",
            })}#repos`}
            className="motion-ink hover:text-ink coarse:inline-flex coarse:min-h-11 coarse:items-center"
          >
            Repositories
          </AppLink>
        </div>
      </div>
    </RailBlock>
  );
}

async function ProjectMembers({ projectId }: { projectId: number }) {
  const result = await getProjectMembers(projectId);
  const members = Array.isArray(result) ? result : [];
  const names = members
    .map((member) => member.user?.name)
    .filter(Boolean)
    .join(" · ");

  return (
    <MetadataItem>
      {names ? (
        <AppLink
          href={settingsHref({
            section: "project",
            projectId,
            group: "members",
          })}
          className="motion-ink hover:text-art hover:underline coarse:inline-flex coarse:min-h-11 coarse:items-center"
        >
          {names}
        </AppLink>
      ) : undefined}
    </MetadataItem>
  );
}
