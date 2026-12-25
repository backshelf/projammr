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
  getProjectCounts,
  getProjectHeatmap,
  getProjectPlugins,
  getProjectSetup,
  getSessionDaws,
} from "@/actions/projects";
import type { getStatuses } from "@/actions/statuses";
import { ActivityFeed } from "@/components/activity/ActivityFeed";
import { ArtProvider } from "@/components/art/ArtProvider";
import { FeedbackSection } from "@/components/project-home/FeedbackSection";
import { JobsSection } from "@/components/project-home/JobsSection";
import { NewSection } from "@/components/project-home/NewSection";
import { AddTrackAction } from "@/components/project-home/AddTrackAction";
import { ContinueSection } from "@/components/project-home/ContinueSection";
import { ProjectQuickstart } from "@/components/project-home/ProjectQuickstart";
import { RecordVisit } from "@/components/project-home/RecordVisit";
import {
  isProjectEmpty,
  NEWS_SECTIONS,
  splitAfterNews,
  stepsLead,
  stepsToShow,
} from "@/components/project-home/setup";
import { TracksSection } from "@/components/project-home/TracksSection";
import { QuietSection } from "@/components/project-home/QuietSection";
import { TodayReadout } from "@/components/project-home/TodayReadout";
import type { InitialHeatmap } from "@/components/project-home/WeekStrip";
import { UnassignedSetsSection } from "@/components/project-home/UnassignedSetsSection";
import {
  AudioImportProvider,
  ImportAudioButton,
} from "@/components/audio-import/AudioImport";
import { AttachmentList } from "@/components/attachments/AttachmentList";
import { Breadcrumbs } from "@/components/layout/Breadcrumbs";
import { DynamicEntityBoard } from "@/components/tables/DynamicEntityBoard";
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
import { ArchivedProjectNote } from "@/components/project/ArchiveProjectButton";
import { withoutArchived } from "@/lib/archived";
import { hasSaves, yearHeatmapQuery } from "@/lib/heatmap-range";
import { lastLayoutOf } from "@/lib/table-layout";
import type { TableSearchParams } from "@/lib/table-params";
import { cachedFormatters } from "@/lib/formatters";
import { cachedPolicies } from "@/lib/policies/server";
import { cachedEffectiveSettings } from "@/lib/settings/server";
import { settingsHref } from "@/lib/settings/href";
import { PageSections } from "@/components/layout/PageSections";
import {
  CommentSectionFallback,
  InventorySectionFallback,
  OpenActivityFallback,
  ProjectBodyFallback,
  TodayReadoutFallback,
  WorkHeatmapFallback,
} from "@/components/layout/SectionFallbacks";
import { createBreadcrumbs, hrefFromParsedRoute } from "@/lib/utils";
import { pluralizeCount } from "@workspace/session-diff/format";
import { Plus, Settings } from "@backshelf/icons";
import type { Link as LinkType } from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";
import { loaded } from "@/lib/loaded";
import { roleSatisfies } from "@/lib/roles";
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

  const last = lastLayoutOf(
    settings.values["tables.lastLayouts"],
    projectId,
    "projectCollections"
  );
  const view = query.view ?? last?.view ?? "list";

  // The byline, the collections table and the members rail all fetch behind
  // their own boundaries, so the masthead paints without waiting on them.
  const statusesPromise = cachedStatuses(projectId);
  // The rail counts every live collection in the project, which the paginated
  // table feed deliberately does not.
  const allCollectionsPromise = cachedCollectionSummaries(projectId);
  const collectionsPromise = allCollectionsPromise.then((collections) =>
    isActionError(collections) ? collections : withoutArchived(collections)
  );
  const labelsPromise = cachedLabels(projectId);
  const collectionsPagePromise =
    view === "board"
      ? undefined
      : getCollectionsPageForProject(projectId, {
          sort: last?.sort,
          pageSize: settings.values["tables.rowsPerLoad"],
        });
  const countsPromise = getProjectCounts(projectId);
  const isEmptyPromise = Promise.all([
    allCollectionsPromise,
    countsPromise,
  ]).then(([collections, counts]) => isProjectEmpty({ collections, counts }));
  const setupPromise = getProjectSetup(projectId);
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
  const canInvite = roleSatisfies(
    project.role,
    settings.values["project-sharing.whoMayInvite"]
  );
  const links = (project.links as LinkType[]) || [];

  const collectionsAction = (
    <div className={"flex items-center gap-2"}>
      <ViewSwitcher
        current={view}
        projectId={projectId}
        place="projectCollections"
      />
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
    <AudioImportProvider projectId={projectId}>
      <ArtProvider
        artwork={project.artwork}
        className={cn(
          CANVAS,
          "h-full w-full max-w-full overflow-y-auto",
          // What is new is what a phone is opened for, so the details, which
          // stand between the masthead and the body on other pages, follow it.
          "phone:grid-rows-[max-content_1fr_max-content] phone:[grid-template-areas:'head'_'body'_'rail']"
        )}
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
            <>
              <Suspense fallback={<ProjectBylineFallback />}>
                <ProjectBylineSection
                  collectionsPromise={collectionsPromise}
                  countsPromise={countsPromise}
                />
              </Suspense>
              {project.archivedAt !== null && (
                <ArchivedProjectNote
                  projectId={projectId}
                  projectName={project.name}
                  canUnarchive={project.role === "owner"}
                />
              )}
              <Button
                variant="outline"
                size="sm"
                className="border-rule-strong bg-glass text-ink backdrop-blur-sm"
                asChild
              >
                <AppLink href={settingsHref({ section: "project", projectId })}>
                  <Settings data-icon="inline-start" />
                  <span className="phone:sr-only">Project settings</span>
                </AppLink>
              </Button>
            </>
          }
        >
          <Suspense fallback={<TodayReadoutFallback />}>
            <ProjectMastheadReadout
              projectId={projectId}
              today={todayPromise}
              initialHeatmap={heatmapPromise}
              canEdit={canEdit}
              isEmptyPromise={isEmptyPromise}
              setupPromise={setupPromise}
            />
          </Suspense>
        </Masthead>
        <div className={BODY}>
          <Suspense fallback={<ProjectBodyFallback />}>
            <ProjectHomeBody
              project={project}
              projectId={projectId}
              links={links}
              canEdit={canEdit}
              canInvite={canInvite}
              wantsSteps={settings.values["pages.getStarted"]}
              view={view}
              query={query}
              library={library}
              order={shell.projectHomeSections}
              collectionsAction={collectionsAction}
              isEmptyPromise={isEmptyPromise}
              setupPromise={setupPromise}
              todayPromise={todayPromise}
              collectionsPromise={collectionsPromise}
              collectionsPagePromise={collectionsPagePromise}
              statusesPromise={statusesPromise}
              labelsPromise={labelsPromise}
              countsPromise={countsPromise}
              heatmapPromise={heatmapPromise}
            />
          </Suspense>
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
                {canInvite && (
                  <AppLink
                    href={settingsHref({
                      section: "project",
                      projectId,
                      group: "members",
                    })}
                    className="mt-1 inline-flex w-fit text-small text-ink-soft motion-ink hover:text-ink hover:underline coarse:min-h-11 coarse:items-center"
                  >
                    Invite
                    <span className="sr-only"> people to this project</span>
                  </AppLink>
                )}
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
              countsPromise={countsPromise}
            />
          </Suspense>
          <Suspense fallback={<ProjectStudioRailFallback />}>
            <ProjectStudioRailBlock
              projectId={projectId}
              countsPromise={countsPromise}
              todayPromise={todayPromise}
            />
          </Suspense>
        </RightSideBlur>
      </ArtProvider>
    </AudioImportProvider>
  );
}

function ProjectBylineFallback() {
  return (
    <span
      data-slot="project-byline-fallback"
      aria-hidden
      className="inline-block text-body"
    >
      <span className="inline-block h-[0.85em] w-56 max-w-full rounded-sm border border-rule/70 bg-paper-sunk align-middle" />
    </span>
  );
}

/**
 * Awaits `todayPromise`, `isEmptyPromise` and `setupPromise` (plus
 * `getMyMachines()` for an editor still to track a folder) so
 * `ProjectQuickstart` and conditional upper-flow
 * sections (`new`, `unassigned-sets`, `quiet`) resolve atomically with
 * `overview` and `collections`, preventing populated upper sections from
 * shifting painted tables downward and empty sections from reserving dead
 * space. Slower lower sections keep their own nested `Suspense` boundaries.
 */
async function ProjectHomeBody({
  project,
  projectId,
  links,
  canEdit,
  canInvite,
  wantsSteps,
  view,
  query,
  library,
  order,
  collectionsAction,
  isEmptyPromise,
  setupPromise,
  todayPromise,
  collectionsPromise,
  collectionsPagePromise,
  statusesPromise,
  labelsPromise,
  countsPromise,
  heatmapPromise,
}: {
  project: Exclude<
    Awaited<ReturnType<typeof cachedProject>>,
    import("@workspace/api/lib/action-result").ActionError
  >;
  projectId: number;
  links: LinkType[];
  canEdit: boolean;
  canInvite: boolean;
  /** The viewer's `pages.getStarted`. */
  wantsSteps: boolean;
  view: "list" | "board";
  query: TableSearchParams;
  library: boolean;
  order: Awaited<
    ReturnType<typeof cachedPolicies>
  >["shell"]["projectHomeSections"];
  collectionsAction: ReactNode;
  isEmptyPromise: Promise<boolean>;
  setupPromise: ReturnType<typeof getProjectSetup>;
  todayPromise: ReturnType<typeof cachedProjectToday>;
  collectionsPromise: ReturnType<typeof getCollectionSummaries>;
  collectionsPagePromise:
    ReturnType<typeof getCollectionsPageForProject> | undefined;
  statusesPromise: ReturnType<typeof getStatuses>;
  labelsPromise: ReturnType<typeof getLabels>;
  countsPromise: ReturnType<typeof getProjectCounts>;
  heatmapPromise: Promise<{
    days: import("@workspace/api/api").HeatmapDay[];
    query: { from: number; to: number; tz: string };
  } | null>;
}) {
  const [today, isEmpty, setup, counts] = await Promise.all([
    todayPromise,
    isEmptyPromise,
    setupPromise,
    countsPromise,
  ]);
  const steps = stepsToShow({
    setup,
    empty: isEmpty,
    canEdit,
    canInvite,
    wanted: wantsSteps,
  });
  const machinesResult =
    canEdit && steps && !steps.hasSaves ? await getMyMachines() : null;
  const machines =
    machinesResult && !isActionError(machinesResult)
      ? machinesResult.machines
      : [];

  const quickstart = steps && (
    <ProjectQuickstart
      projectId={projectId}
      canEdit={canEdit}
      canInvite={canInvite}
      empty={isEmpty}
      setup={steps}
      machines={machines}
    />
  );
  const [news, rest] =
    quickstart && !stepsLead({ empty: isEmpty, today })
      ? splitAfterNews(order)
      : [[], order];
  const sections = {
    new: (
      <NewSection
        projectId={projectId}
        today={todayPromise}
        canEdit={canEdit}
      />
    ),
    feedback: (
      <Suspense fallback={null}>
        <FeedbackSection projectId={projectId} canEdit={canEdit} />
      </Suspense>
    ),
    continue: (
      <ContinueSection
        projectId={projectId}
        today={todayPromise}
        canEdit={canEdit}
      />
    ),
    "unassigned-sets": (
      <UnassignedSetsSection
        projectId={projectId}
        today={todayPromise}
        canEdit={canEdit}
      />
    ),
    quiet: (
      <QuietSection
        projectId={projectId}
        today={todayPromise}
        canEdit={canEdit}
      />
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
              project.description ? JSON.stringify(project.description) : ""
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
            <SectionHead action={collectionsAction}>COLLECTIONS</SectionHead>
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
    tracks:
      canEdit && !isActionError(counts) && counts.activeTracks === 0 ? (
        <EmptySection
          label={"TRACKS"}
          empty
          addControl={<AddTrackAction projectId={projectId} />}
        >
          {null}
        </EmptySection>
      ) : (
        <Suspense
          fallback={
            <section>
              <SectionHead>TRACKS</SectionHead>
              <TableSkeleton />
            </section>
          }
        >
          <TracksSection projectId={projectId} canEdit={canEdit} />
        </Suspense>
      ),
    plugins: (
      <Suspense fallback={<InventorySectionFallback />}>
        <PluginInventorySection
          projectId={projectId}
          countsPromise={countsPromise}
        />
      </Suspense>
    ),
    samples: (
      <Suspense fallback={<InventorySectionFallback />}>
        <SamplesInventorySection projectId={projectId} library={library} />
      </Suspense>
    ),
    heatmap: (
      <Suspense fallback={<WorkHeatmapFallback />}>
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
          <LinkItems links={links} projectId={projectId} canEdit={canEdit} />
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
      <Suspense fallback={<CommentSectionFallback />}>
        <CommentSection entityType="project" entityId={projectId} />
      </Suspense>
    ),
    add: <AddLine label={"Add to this project"} />,
    // The steps are an empty project's page, with no list to hold a place for.
    activity: isEmpty ? null : (
      <Suspense fallback={<OpenActivityFallback />}>
        <ActivityFeed projectId={projectId} limit={8} defaultOpen />
      </Suspense>
    ),
  };

  return (
    <SectionFold>
      {!isActionError(today) && (
        <RecordVisit
          projectId={projectId}
          // Nobody has seen anything on an empty page, so what lands after it,
          // a set dit finds that was saved before it included, is still news.
          readAt={isEmpty ? project.createdAt : today.readAt}
        />
      )}
      {news.length > 0 && (
        <PageSections order={news} paired={NEWS_SECTIONS} sections={sections} />
      )}
      {quickstart}
      <PageSections order={rest} paired={NEWS_SECTIONS} sections={sections} />
      <p className="text-micro text-ink-soft">
        <AppLink
          href={settingsHref({
            section: "personal",
            group: "pages",
            key: "pages.projectHomeSections",
          })}
          className="underline-offset-4 motion-ink hover:text-ink hover:underline coarse:inline-flex coarse:min-h-11 coarse:items-center"
        >
          Customise this page
        </AppLink>
      </p>
    </SectionFold>
  );
}

async function ProjectMastheadReadout({
  projectId,
  today,
  initialHeatmap,
  canEdit,
  isEmptyPromise,
  setupPromise,
}: {
  projectId: number;
  today: ReturnType<typeof cachedProjectToday>;
  initialHeatmap: InitialHeatmap;
  canEdit: boolean;
  isEmptyPromise: Promise<boolean>;
  setupPromise: ReturnType<typeof getProjectSetup>;
}) {
  const [empty, setup] = await Promise.all([isEmptyPromise, setupPromise]);

  return (
    <>
      <TodayReadout
        projectId={projectId}
        today={today}
        initialHeatmap={initialHeatmap}
        canEdit={canEdit}
        empty={empty}
        hasSaves={isActionError(setup) || setup.hasSaves}
      />
      {/* An empty project's quickstart has its own. */}
      {!empty && (
        <ImportAudioButton
          variant="outline"
          size="sm"
          // On a phone it is in the dock's + sheet.
          className="mt-4 phone:hidden"
        />
      )}
    </>
  );
}

async function ProjectBylineSection({
  collectionsPromise,
  countsPromise,
}: {
  collectionsPromise: ReturnType<typeof getCollectionSummaries>;
  countsPromise: ReturnType<typeof getProjectCounts>;
}) {
  const counts = await countsPromise;

  return (
    <Arrive>
      <ProjectByline
        collectionsPromise={collectionsPromise}
        trackCount={isActionError(counts) ? 0 : counts.activeTracks}
        archivedTrackCount={isActionError(counts) ? 0 : counts.archivedTracks}
        sessionCount={isActionError(counts) ? 0 : counts.activeSessions}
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
  const [
    pageResult,
    statusesResult,
    labelsResult,
    levelsResult,
    customFields,
    settings,
  ] = await Promise.all([
    pagePromise,
    statusesPromise,
    labelsPromise,
    cachedPriorityLevels(projectId),
    cachedCustomFields(projectId, "collection"),
    cachedEffectiveSettings(projectId),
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
      layout={
        lastLayoutOf(
          settings.values["tables.lastLayouts"],
          projectId,
          "projectCollections"
        )?.layout
      }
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
  countsPromise,
}: {
  projectId: number;
  countsPromise: ReturnType<typeof getProjectCounts>;
}) {
  const [pluginsResult, countsResult] = await Promise.all([
    getProjectPlugins(projectId),
    countsPromise,
  ]);

  return (
    <Arrive>
      <PluginInventory
        projectId={projectId}
        plugins={isActionError(pluginsResult) ? [] : pluginsResult}
        sessionCount={
          isActionError(countsResult) ? 0 : countsResult.activeSessions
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
    <DynamicEntityBoard
      kind="collection"
      projectId={projectId}
      statuses={isActionError(statusesResult) ? [] : statusesResult}
      filters={{ q: query.q }}
    />
  );
}

function ProjectStudioRailFallback() {
  return (
    <RailBlock data-slot="project-studio-rail-fallback" aria-hidden>
      <RailLabel>STUDIO</RailLabel>
      <div className="flex flex-col gap-1 text-small">
        <span className="inline-block text-small">
          <span className="inline-block h-[0.85em] w-28 max-w-full rounded-sm border border-rule/70 bg-paper-sunk align-middle" />
        </span>
        <span className="inline-block text-micro">
          <span className="inline-block h-[0.85em] w-36 max-w-full rounded-sm border border-rule/70 bg-paper-sunk align-middle" />
        </span>
      </div>
    </RailBlock>
  );
}

async function ProjectStudioRailBlock({
  projectId,
  countsPromise,
  todayPromise,
}: {
  projectId: number;
  countsPromise: ReturnType<typeof getProjectCounts>;
  todayPromise: ReturnType<typeof cachedProjectToday>;
}) {
  const [countsResult, todayResult] = await Promise.all([
    countsPromise,
    todayPromise,
  ]);
  const sessionCount = isActionError(countsResult)
    ? 0
    : countsResult.activeSessions;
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
            href={hrefFromParsedRoute({ kind: "repos" }, projectId)}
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
