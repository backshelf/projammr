import { cn } from "@workspace/ui/lib/utils";
import { roleSatisfies } from "@/lib/roles";
import { BODY, CANVAS, MASTHEAD_AREA } from "@/components/layout/shell";
import {
  getSessionBranches,
  getSessionCommits,
  getSessionPresence,
  getSessionSaves,
} from "@/actions/sessions";
import {
  cachedCollection,
  cachedProject,
  cachedSession,
} from "@/lib/server-data";
import { StarFilled } from "@backshelf/icons";
import { ArtProvider } from "@/components/art/ArtProvider";
import { AttachmentList } from "@/components/attachments/AttachmentList";
import { Breadcrumbs } from "@/components/layout/Breadcrumbs";
import CommentSection from "@/components/comments/CommentSection";
import Description from "@/components/editing/Description";
import InlinePropertyEditor from "@/components/editing/InlinePropertyEditor";
import InlineTitleEditor from "@/components/editing/InlineTitleEditor";
import { SetActionsMenu } from "@/components/session/SetActionsMenu";
import { SessionArrangement } from "@/components/session/SessionArrangement";
import MainToggle from "@/components/session/MainToggle";
import { SessionSamples } from "@/components/session/SessionSamples";
import { Masthead } from "@/components/masthead/Masthead";
import { MetadataItem } from "@workspace/ui/components/layout/metadata-item";
import { OpenInDawButton } from "@/components/session/OpenInDawButton";
import { OpenInLiveFlag } from "@/components/session/OpenInLiveFlag";
import { SessionBranchPicker } from "@/components/session/SessionBranchPicker";
import { resolveBranchSessionView } from "@/components/session/branch-state";
import {
  holderOfSession,
  restoreHolderOfSession,
} from "@/components/session/open-in-daw";
import RightSideBlur, {
  RailCollapseButton,
} from "@/components/layout/RightSideBlur";
import { AppLink } from "@/components/navigation/AppLink";
import { ArchivedFlag } from "@/components/track/ArchivedFlag";
import {
  RailBlock,
  RailIdentity,
  RailLabel,
} from "@workspace/ui/components/layout/rail";
import {
  AddLine,
  EmptySection,
  SectionFold,
} from "@workspace/ui/components/layout/empty-section";
import { SectionHead } from "@workspace/ui/components/layout/section-head";
import { isBlankStoredDocument } from "@workspace/ui/lib/block-document";
import { cachedFormatters } from "@/lib/formatters";
import { cachedPolicies } from "@/lib/policies/server";
import { PageSections } from "@/components/layout/PageSections";
import { CommentSectionFallback } from "@/components/layout/SectionFallbacks";
import { createBreadcrumbs, hrefFromParsedRoute } from "@/lib/utils";
import {
  dawCanReport,
  dawLabel,
  dawNameOf,
  isHandAdded,
  structureEmptyLabel,
} from "@/lib/daw";
import {
  SessionCommitLog,
  SessionSaveLog,
} from "@/components/session/SessionCommitLog";
import {
  SessionSaveDiffCard,
  SINCE_PREVIOUS_SAVE,
} from "@/components/session/SessionSaveDiffCard";
import {
  buildCommits,
  FIRST_COMMITS,
  foldLog,
  resolveBranchName,
  uncommittedSaves,
  withBranchHref,
} from "@workspace/ui/lib/commit-log";
import { isActionError } from "@workspace/api/lib/action-result";
import { ReadErrorState } from "@/components/feedback/ReadErrorState";
import { loaded, loadedInProject, redirectIfUnauthorized } from "@/lib/loaded";
import { searchParam, type RouteSearchParams } from "@/modules/route-module";
import { LinkToDialog } from "@/components/product-linking/LinkToDialog";
import { Button } from "@workspace/ui/components/button";
import { Link } from "@backshelf/icons";
import { Suspense } from "react";

/** How many saves the session page shows before pointing at the history page. */
const VISIBLE_SAVES = 6;

/** How many log rows the History section shows before pointing at the history page. */
const LOG_ROWS = 6;

export default async function SessionPage({
  projectId,
  collectionId,
  trackId,
  sessionId,
  searchParams = {},
}: {
  projectId: number;
  collectionId?: number;
  trackId?: number;
  sessionId: number;
  searchParams?: RouteSearchParams;
}) {
  const requestedBranch = searchParam(searchParams.branch);
  const requestedBranchName = requestedBranch?.trim() || null;

  const sessionProm = cachedSession(sessionId);
  const projectProm = cachedProject(projectId);
  const collectionProm = collectionId
    ? cachedCollection(collectionId)
    : undefined;
  const branchesProm = getSessionBranches(sessionId);
  // Load enough saves with meta so viewing a non-current branch finds its latest and baseline saves.
  const savesProm = getSessionSaves(sessionId, 100, { includeMeta: true });
  // Online machines of this user: tracking ones can open in DAW; any online one can restore.
  const presenceProm = getSessionPresence(sessionId);
  const formatProm = cachedFormatters(projectId);
  const policiesProm = cachedPolicies(projectId);
  const requestedCommitsProm = requestedBranchName
    ? getSessionCommits(sessionId, {
        branch: requestedBranchName,
        limit: FIRST_COMMITS,
        includeMeta: true,
      })
    : undefined;

  // Attach no-op rejection handlers so an early notFound() exit
  // never surfaces unhandled promise rejections from in-flight parallel reads.
  for (const prom of [
    projectProm,
    collectionProm,
    branchesProm,
    savesProm,
    presenceProm,
    formatProm,
    policiesProm,
    requestedCommitsProm,
  ]) {
    prom?.catch(() => {});
  }

  const sessionResult = await sessionProm;
  const session = loadedInProject(sessionResult, projectId, {
    collectionId,
    trackId,
  });

  const initialBranch = resolveBranchName({
    requested: requestedBranch,
    currentBranchName: session.currentBranchName,
  });
  const commitsProm =
    requestedCommitsProm && initialBranch === requestedBranchName
      ? requestedCommitsProm
      : getSessionCommits(sessionId, {
          branch: initialBranch,
          limit: FIRST_COMMITS,
          includeMeta: requestedBranch != null,
        });

  const [
    projectResult,
    collectionResult,
    branchesResult,
    savesResult,
    initialCommitsResult,
    presenceResult,
    format,
    { shell },
  ] = await Promise.all([
    projectProm,
    collectionProm,
    branchesProm,
    savesProm,
    commitsProm,
    presenceProm,
    formatProm,
    policiesProm,
  ]);

  const project = loaded(projectResult);
  const collection = collectionResult
    ? loadedInProject(collectionResult, projectId)
    : undefined;
  if (isActionError(branchesResult)) redirectIfUnauthorized(branchesResult);
  if (isActionError(savesResult)) redirectIfUnauthorized(savesResult);
  const branchesError = isActionError(branchesResult)
    ? branchesResult.error
    : null;
  const branches = isActionError(branchesResult) ? [] : branchesResult;
  const saves = isActionError(savesResult) ? [] : savesResult;
  const activeBranchName = resolveBranchName({
    requested: requestedBranch,
    currentBranchName: session.currentBranchName,
    branches,
  });
  const activeBranch = branches.find(
    (branch) => branch.name === activeBranchName
  );
  const commitsResult =
    activeBranchName !== initialBranch
      ? await getSessionCommits(sessionId, {
          branch: activeBranchName,
          limit: FIRST_COMMITS,
          includeMeta: true,
        })
      : initialCommitsResult;
  if (isActionError(commitsResult)) redirectIfUnauthorized(commitsResult);
  const historyError = isActionError(commitsResult)
    ? commitsResult.error
    : isActionError(savesResult)
      ? savesResult.error
      : null;
  const commits = isActionError(commitsResult) ? [] : commitsResult;
  const holder = holderOfSession(presenceResult);
  const restoreHolder = restoreHolderOfSession(presenceResult);
  const renderedAt = new Date().toISOString();

  const canEdit = roleSatisfies(project.role, "editor");
  const createdAt = new Date(session.createdAt);
  const updatedAt = new Date(session.updatedAt);

  // A session is not always assigned to a track.
  const track = session.track ?? undefined;

  const branchView = resolveBranchSessionView({
    session,
    activeBranch,
    saves,
    branchCommits: commits,
    format,
  });
  const {
    meta: activeMeta,
    savedAt,
    machineName,
    previous,
    branchSaves,
    latestSaves,
    deepDiffRefs,
  } = branchView;

  const musicalKey = format.key(activeMeta.rootNote, activeMeta.scale);
  const tempo =
    activeMeta.tempo == null
      ? null
      : format.tempo(activeMeta.tempo, { unit: true });

  const dawDisplayName = dawNameOf(session);

  // A field a DAW never reports stays off the rail entirely — showing it
  // with "Not set" reads as pending, as though scanning again could fill it
  // in. `SCENES` folds away on the same reasoning, but by whether the DAW
  // actually reported a count rather than by its declared capabilities.
  const dawMetadata: { label: string; value: string | number | null }[] = [
    { label: "DAW", value: dawLabel(session, activeMeta.dawVersion) },
    ...(dawCanReport(session, "tempo")
      ? [{ label: "TEMPO", value: tempo }]
      : []),
    ...(dawCanReport(session, "timeSignature")
      ? [{ label: "TIME SIGNATURE", value: activeMeta.timeSignature }]
      : []),
    ...(dawCanReport(session, "key")
      ? [{ label: "KEY", value: musicalKey }]
      : []),
    ...(dawCanReport(session, "structure")
      ? [{ label: "SET TRACKS", value: activeMeta.tracksCount }]
      : []),
    ...(activeMeta.scenesCount == null
      ? []
      : [{ label: "SCENES", value: activeMeta.scenesCount }]),
  ];

  const samplePaths =
    activeMeta.samplePaths ?? session.samples?.map((s) => s.path) ?? [];
  const hasSamples = samplePaths.length > 0;

  const byline = [
    dawDisplayName,
    branches.length > 0 ? activeBranchName : null,
    tempo,
    musicalKey,
    savedAt ? `saved ${format.relative(savedAt)}` : null,
  ].filter(Boolean);

  const baseHistoryHref = hrefFromParsedRoute(
    { kind: "session-history", sessionId, trackId, collectionId },
    projectId
  );
  const historyHref =
    branches.length > 0
      ? withBranchHref(baseHistoryHref, activeBranchName)
      : baseHistoryHref;

  // A set that is only what someone typed has no file, tracks or history.
  const handAdded = isHandAdded(session);
  const place = {
    id: sessionId,
    name: session.name,
    trackId: session.trackId,
    main: session.main,
  };
  // The set's address without the track, which moving it would make wrong.
  const homeHref = hrefFromParsedRoute(
    { kind: "session", sessionId },
    projectId
  );
  const deletedHref = hrefFromParsedRoute(
    track
      ? { kind: "track", trackId: track.id, collectionId }
      : { kind: "session-all" },
    projectId
  );

  const uncommitted = uncommittedSaves({
    commits,
    saves: branchSaves,
    branchId: activeBranch?.id,
    capabilities: session.dawCapabilities,
    format,
  });
  const branchCommitCount =
    activeBranch?.commitCount ?? session.history.commits;
  const branchSaveCount = activeBranch?.saveCount ?? session.saveCount;

  return (
    <ArtProvider
      artwork={session.artwork}
      className={cn(CANVAS, "h-full w-full max-w-full overflow-y-auto")}
    >
      <Masthead
        className={MASTHEAD_AREA}
        hasRail
        crumbs={
          <Breadcrumbs
            crumbs={createBreadcrumbs(project, { collection, track, session })}
          />
        }
        eyebrow={
          session.main ? (
            <>
              <StarFilled
                size={11}
                aria-hidden
                className="mr-1 inline-block align-[-1px]"
              />
              Main set
            </>
          ) : (
            "Set"
          )
        }
        compact
        title={
          <InlineTitleEditor
            value={session.name}
            entityType="session"
            entityId={sessionId}
            fieldName="name"
          />
        }
        byline={
          <>
            {byline.length > 0 && <span>{byline.join(" · ")}</span>}
            <OpenInLiveFlag openOn={session.openOn} dawName={session.dawName} />
            {session.archived && <ArchivedFlag />}
            {canEdit && (
              <SetActionsMenu
                set={place}
                homeHref={homeHref}
                deletedHref={deletedHref}
              />
            )}
          </>
        }
      />
      <div className={BODY}>
        {session.trackId == null && canEdit && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-rule pb-4">
            <div>
              <p className="text-body text-ink">
                This set isn&apos;t on a track yet.
              </p>
              <p className="text-small text-ink-soft">
                Link it so collaborators find it from the song.
              </p>
            </div>
            <LinkToDialog targetKind="session" set={place}>
              <Button variant="outline" size="sm">
                <Link data-icon="inline-start" />
                Link to a track
              </Button>
            </LinkToDialog>
          </div>
        )}
        {/* Only a set in a dit repo has content to read it from. */}
        {session.repoId != null && (
          <SessionArrangement key={sessionId} sessionId={sessionId} />
        )}
        <SectionFold>
          <PageSections
            order={shell.entityPageSections.session}
            sections={{
              notes: (
                <EmptySection
                  label={"NOTES"}
                  empty={isBlankStoredDocument(session.notes)}
                  add={canEdit ? "Notes" : undefined}
                >
                  <Description
                    entityType="session"
                    entityId={session.id}
                    fieldName="notes"
                    text={session.notes ? JSON.stringify(session.notes) : ""}
                    label="NOTES"
                  />
                </EmptySection>
              ),
              structure: (
                <EmptySection
                  label={"STRUCTURE"}
                  empty={!activeMeta.structure}
                  emptyLabel={structureEmptyLabel(session)}
                >
                  {activeMeta.structure && (
                    <section>
                      <SectionHead
                        count={activeMeta.structure.tracks.length}
                        action={
                          activeMeta.structure.clips && (
                            <span className="text-micro text-ink-soft">
                              {format.number(activeMeta.structure.clips.audio)}{" "}
                              audio ·{" "}
                              {format.number(activeMeta.structure.clips.midi)}{" "}
                              midi clips
                            </span>
                          )
                        }
                      >
                        STRUCTURE
                      </SectionHead>
                      <SessionSaveDiffCard
                        sessionId={sessionId}
                        fromRef={deepDiffRefs?.from ?? null}
                        toRef={deepDiffRefs?.to ?? null}
                        beforeMeta={previous?.meta ?? null}
                        afterMeta={activeMeta}
                        capabilities={session.dawCapabilities}
                        saves={latestSaves}
                        daw={dawLabel(session, activeMeta.dawVersion)}
                        changesHeading={SINCE_PREVIOUS_SAVE}
                        asOf={renderedAt}
                        controlsKey={`${activeBranchName}:${previous?.id ?? "first"}:${savedAt ?? "none"}`}
                        defaultMode="whole"
                      />
                    </section>
                  )}
                </EmptySection>
              ),
              attachments: (
                <EmptySection
                  label={"ATTACHMENTS"}
                  empty={session.attachments.length === 0}
                  add={canEdit ? "Attachment" : undefined}
                >
                  <section>
                    <SectionHead>ATTACHMENTS</SectionHead>
                    <AttachmentList
                      attachments={session.attachments}
                      attachTo={"session"}
                      parentId={sessionId}
                      trackId={session.trackId}
                      trackVersions={session.trackVersions}
                    />
                  </section>
                </EmptySection>
              ),
              samples: (
                <EmptySection
                  label={"SAMPLES"}
                  empty={
                    // A set in a dit repo reports its references whatever its
                    // DAW's module says it can.
                    (!dawCanReport(session, "samplePaths") &&
                      session.repoId == null) ||
                    !hasSamples
                  }
                >
                  <SessionSamples
                    session={session}
                    defaults={shell.inventoryDefaults.samples}
                  />
                </EmptySection>
              ),
              history:
                historyError !== null ? (
                  <section>
                    <SectionHead>HISTORY</SectionHead>
                    <ReadErrorState
                      variant="compact"
                      title="Couldn't load set history."
                      detail="Your saves and commits are safe. Retry when your connection stabilizes."
                    />
                  </section>
                ) : (
                  <EmptySection
                    label={"HISTORY"}
                    empty={branchSaveCount === 0 && commits.length === 0}
                    emptyLabel={handAdded ? undefined : "No saves yet"}
                  >
                    <section>
                      <SectionHead
                        count={
                          commits.length > 0
                            ? branchCommitCount
                            : branchSaveCount
                        }
                        action={
                          <AppLink
                            href={historyHref}
                            className="text-micro text-ink-soft hover:text-ink"
                          >
                            {commits.length > 0 && branchCommitCount > LOG_ROWS
                              ? `All ${branchCommitCount} commits`
                              : commits.length === 0 &&
                                  branchSaveCount > VISIBLE_SAVES
                                ? `All ${branchSaveCount} saves`
                                : "View full history"}
                          </AppLink>
                        }
                      >
                        HISTORY
                      </SectionHead>
                      {commits.length > 0 ? (
                        <SessionCommitLog
                          entries={foldLog(
                            buildCommits({
                              commits,
                              saves: branchSaves,
                              capabilities: session.dawCapabilities,
                              format,
                            }),
                            false
                          ).slice(0, LOG_ROWS)}
                          uncommitted={uncommitted.slice(0, VISIBLE_SAVES)}
                          historyHref={historyHref}
                          canEdit={canEdit}
                          restoreOn={restoreHolder?.name ?? null}
                          retentionDays={session.history.contentRetentionDays}
                          format={format}
                        />
                      ) : (
                        <SessionSaveLog
                          saves={uncommitted.slice(0, VISIBLE_SAVES)}
                          historyHref={historyHref}
                          retentionDays={session.history.contentRetentionDays}
                          format={format}
                        />
                      )}
                    </section>
                  </EmptySection>
                ),
              comments: (
                <Suspense fallback={<CommentSectionFallback />}>
                  <CommentSection entityType="session" entityId={sessionId} />
                </Suspense>
              ),
              add: <AddLine label={"Add to this set"} />,
            }}
          />
        </SectionFold>
      </div>
      <RightSideBlur
        more={
          <>
            <RailBlock>
              <InlinePropertyEditor
                label="LOCAL FILEPATH"
                value={session.localFilepath || undefined}
                type="text"
                entityType="session"
                entityId={sessionId}
                fieldName="localFilepath"
                placeholder="/path/to/project"
                copyable
              />
              <RailLabel>FILE CREATED AT</RailLabel>
              <MetadataItem>
                {session.localFileCreatedAt &&
                  format.dateTime(session.localFileCreatedAt)}
              </MetadataItem>
            </RailBlock>
            <RailBlock rows>
              <div>
                <RailLabel>CREATED</RailLabel>
                <MetadataItem>{format.dateTime(createdAt)}</MetadataItem>
              </div>
              <div>
                <RailLabel>DETAILS EDITED</RailLabel>
                <MetadataItem>{format.dateTime(updatedAt)}</MetadataItem>
              </div>
            </RailBlock>
          </>
        }
      >
        <RailIdentity
          title={session.name}
          action={<RailCollapseButton />}
          subtitle={
            track ? (
              <AppLink
                href={hrefFromParsedRoute(
                  { kind: "track", trackId: track.id, collectionId },
                  projectId
                )}
                className="motion-ink hover:text-ink"
              >
                {track.title}
              </AppLink>
            ) : (
              dawDisplayName
            )
          }
        />
        <RailBlock>
          <MainToggle
            sessionId={sessionId}
            isMain={session.main}
            canEdit={canEdit}
          />
        </RailBlock>
        <RailBlock grid>
          <div>
            <RailLabel>MACHINE</RailLabel>
            <MetadataItem>{machineName}</MetadataItem>
          </div>
          <div>
            <RailLabel>
              {session.localFileUpdatedAt ? "FILE MODIFIED" : "LAST SAVED"}
            </RailLabel>
            <MetadataItem>{savedAt && format.dateTime(savedAt)}</MetadataItem>
          </div>
        </RailBlock>
        <RailBlock grid>
          {dawMetadata.map(({ label, value }) => (
            <div key={label}>
              <RailLabel>{label}</RailLabel>
              <MetadataItem>{value}</MetadataItem>
            </div>
          ))}
        </RailBlock>
        {session.repoId != null && session.repoName != null && (
          <RepositoryRail
            projectId={projectId}
            repoId={session.repoId}
            repoName={session.repoName}
          />
        )}
        {session.history.timeInSet > 0 && (
          <TimeInSetRail label={format.timeInSet(session.history.timeInSet)} />
        )}
        {branchesError !== null ? (
          <RailBlock>
            <RailLabel>BRANCH</RailLabel>
            <ReadErrorState variant="compact" title="Couldn't load branches." />
          </RailBlock>
        ) : (
          branches.length > 0 && (
            <RailBlock>
              <RailLabel>BRANCH</RailLabel>
              <SessionBranchPicker
                branches={branches}
                value={activeBranchName}
                now={renderedAt}
              />
            </RailBlock>
          )
        )}
        {!handAdded && (
          <RailBlock>
            <OpenInDawButton
              sessionId={sessionId}
              holder={holder}
              branch={activeBranchName}
            />
          </RailBlock>
        )}
      </RightSideBlur>
    </ArtProvider>
  );
}

/** The rail's Time in the set row: what dit has counted across every commit of the set. */
function TimeInSetRail({ label }: { label: string }) {
  return (
    <RailBlock>
      <RailLabel>TIME IN THE SET</RailLabel>
      <MetadataItem>{label}</MetadataItem>
    </RailBlock>
  );
}

/** The rail's Repository row: the dit repo holding this session's set, linked to its page. */
function RepositoryRail({
  projectId,
  repoId,
  repoName,
}: {
  projectId: number;
  repoId: number;
  repoName: string;
}) {
  return (
    <RailBlock>
      <RailLabel>REPOSITORY</RailLabel>
      <MetadataItem>
        <AppLink
          href={hrefFromParsedRoute({ kind: "repo", repoId }, projectId)}
          className="motion-ink hover:text-ink-soft"
        >
          {repoName}
        </AppLink>
      </MetadataItem>
    </RailBlock>
  );
}
