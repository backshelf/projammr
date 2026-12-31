import { roleSatisfies } from "@/lib/roles";
import { releasePhrase } from "@/lib/release";
import { isReleaseCode, releaseCodeWarning } from "@/lib/release-codes";
import { cn } from "@workspace/ui/lib/utils";
import { BODY, CANVAS, MASTHEAD_AREA } from "@/components/layout/shell";
import { getProjectArtists } from "@/actions/projects";
import { getTracksForCollection } from "@/actions/tracks";
import {
  cachedCollection,
  cachedCustomFields,
  cachedLabels,
  cachedPriorityLevels,
  cachedProject,
  cachedStatuses,
  cachedTrack,
} from "@/lib/server-data";
import { getCachedSession, sessionUser } from "@/lib/session";
import { ActivityFeed } from "@/components/activity/ActivityFeed";
import { LinkToDialog } from "@/components/product-linking/LinkToDialog";
import { AttachmentList } from "@/components/attachments/AttachmentList";
import { Breadcrumbs } from "@/components/layout/Breadcrumbs";
import { TrackCommentSection } from "@/components/comments/CommentSection";
import Description from "@/components/editing/Description";
import { LyricsProvider } from "@/components/editing/LyricsProvider";
import { ImageUploader } from "@/components/uploads/ImageUploader";
import {
  LifecycleRailActions,
  UnarchiveAction,
} from "@/components/editing/ArchiveActions";
import { CustomFieldsBlock } from "@/components/editing/CustomFieldsBlock";
import InlinePropertyEditor from "@/components/editing/InlinePropertyEditor";
import InlineTitleEditor from "@/components/editing/InlineTitleEditor";
import { ArtProvider } from "@/components/art/ArtProvider";
import { EntitySurfaceProvider } from "@/components/commands/entity-surface";
import { CommandRouteTrack } from "@/components/commands/provider";
import { TrackLoudness } from "@/components/loudness/TrackLoudness";
import { TrackSpectrum } from "@/components/spectrum/TrackSpectrum";
import { Masthead } from "@/components/masthead/Masthead";
import { NowPlayingFlag } from "@/components/masthead/NowPlayingFlag";
import { MetadataItem } from "@workspace/ui/components/layout/metadata-item";
import { StatusChip } from "@workspace/ui/components/status-chip";

import RightSideBlur, {
  RailCollapseButton,
} from "@/components/layout/RightSideBlur";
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
import { SharingRail } from "@/components/sharing/SharingRail";
import { StatusDropdown } from "@/components/status/StatusDropdown";
import { DetectedMeta } from "@/components/track-audio/DetectedMeta";
import { TrackAudioSection } from "@/components/track-audio/TrackAudioSection";
import { PinButton } from "@/components/pins/PinButton";
import { TrackVersionsProvider } from "@/components/track-audio/VersionUploads";
import { ArchivedFlag } from "@/components/track/ArchivedFlag";
import { TrackArtists } from "@/components/track/TrackArtists";
import { TrackCollections } from "@/components/track/TrackCollections";
import { TrackExplicitToggle } from "@/components/track/TrackExplicitToggle";
import { TrackLabelsSection } from "@/components/track/TrackLabelsSection";
import { TrackLyrics } from "@/components/track/TrackLyrics";
import { TrackLyricsEditor } from "@/components/track/TrackLyricsEditor";
import { TrackPrioritySection } from "@/components/track/TrackPrioritySection";
import { TrackRelationsSection } from "@/components/track/TrackRelationsSection";
import { TrackRunningOrder } from "@/components/track/TrackRunningOrder";
import { TrackStudioDrawerHost } from "@/components/track/TrackStudioDrawerHost";
import {
  TrackStudioEmptyControl,
  TrackStudioRailBlock,
} from "@/components/track/TrackStudioRailBlock";
import { runningOrder } from "@/components/track/running-order";
import { TrackWorkHeatmap } from "@/components/work-heatmap/TrackWorkHeatmap";
import { cachedFormatters } from "@/lib/formatters";
import { cachedPolicies } from "@/lib/policies/server";
import { PageSections } from "@/components/layout/PageSections";
import {
  ActivityFeedFallback,
  CommentSectionFallback,
  TrackLyricsFallback,
} from "@/components/layout/SectionFallbacks";
import { createBreadcrumbs, hrefFromParsedRoute } from "@/lib/utils";
import { isActionError } from "@workspace/api/lib/action-result";
import { loaded, loadedInProject } from "@/lib/loaded";
import { Suspense } from "react";

export default async function TrackPage({
  projectId,
  trackId,
  collectionId,
}: {
  projectId: number;
  trackId: number;
  collectionId?: number;
}) {
  const [
    projectResult,
    trackResult,
    collectionResult,
    labelsResult,
    levelsResult,
    customFields,
    siblingTracksResult,
    format,
    { shell },
    session,
  ] = await Promise.all([
    cachedProject(projectId),
    cachedTrack(trackId),
    collectionId ? cachedCollection(collectionId) : undefined,
    cachedLabels(projectId),
    cachedPriorityLevels(projectId),
    cachedCustomFields(projectId, "track"),
    // The track's position belongs to its membership of a collection, not to
    // the track, so it only exists when the page was reached through one.
    collectionId ? getTracksForCollection(collectionId) : undefined,
    cachedFormatters(projectId),
    cachedPolicies(projectId),
    getCachedSession(),
  ]);

  const project = loaded(projectResult);
  const track = loadedInProject(trackResult, projectId, { collectionId });
  const collection = collectionResult
    ? loadedInProject(collectionResult, projectId)
    : undefined;
  const viewerId = sessionUser(session)?.id ?? null;

  const statusProm = cachedStatuses(projectId);

  const projectLabels = isActionError(labelsResult) ? [] : labelsResult;
  const priorityLevels = isActionError(levelsResult) ? [] : levelsResult;

  const canEdit = roleSatisfies(project.role, "editor");
  const archived = track.archivedAt !== null;
  const trackRef = {
    kind: "track" as const,
    projectId,
    id: trackId,
    title: track.title,
  };
  // The versions have the masthead to themselves; listing their files again
  // here would offer to delete a version under another name.
  const versionFiles = new Set(track.audios.map((audio) => audio.assetId));
  const attachments = track.attachments.filter(
    (asset) => !versionFiles.has(asset.id)
  );

  const createdAt = new Date(track.createdAt);
  const updatedAt = new Date(track.updatedAt);

  // The listing is already ordered by track number, so the index is the
  // position whether or not every track in the collection has been numbered.
  const siblingTracks = Array.isArray(siblingTracksResult)
    ? siblingTracksResult
    : [];
  const { position, previous, next } = runningOrder(siblingTracks, trackId);
  const neighbourHref = (neighbour: typeof previous) =>
    neighbour && collectionId !== undefined
      ? hrefFromParsedRoute(
          { kind: "track", trackId: neighbour.id, collectionId },
          projectId
        )
      : null;

  // The masthead byline already carries the artists, so the rail places the
  // track instead: which collection it sits in, and where in that running order.
  const railCollectionTitle =
    collection?.title ?? track.collections?.[0]?.title;
  const railSubtitle =
    railCollectionTitle && position !== null
      ? `${railCollectionTitle} · track ${position}`
      : (railCollectionTitle ?? track.artists?.join(", "));

  return (
    <ArtProvider
      artwork={track.artwork}
      playing={{ kind: "track", id: trackId }}
      className={cn(CANVAS, "h-full w-full max-w-full overflow-y-auto")}
    >
      <EntitySurfaceProvider
        previousHref={neighbourHref(previous)}
        nextHref={neighbourHref(next)}
      >
        <CommandRouteTrack
          projectId={projectId}
          track={{ id: track.id, title: track.title, archived }}
        />
        <TrackVersionsProvider
          trackId={trackId}
          audios={track.audios}
          primaryAudio={track.primaryAudio}
        >
          <Masthead
            className={MASTHEAD_AREA}
            hasRail
            cover={
              <ImageUploader
                kind={"track"}
                parentId={trackId}
                currentImage={track.image}
                fallbackImage={track.artwork?.assetPath}
                variant="sleeve"
              />
            }
            collapsedStatus={
              track.status ? (
                <StatusChip
                  colour={track.status.colourHex}
                  percentage={track.status.percentage}
                >
                  {track.status.name}
                </StatusChip>
              ) : undefined
            }
            crumbs={
              <Breadcrumbs
                crumbs={createBreadcrumbs(project, { collection, track })}
              />
            }
            barcode={
              isReleaseCode("isrc", track.isrc)
                ? { value: track.isrc, kind: "ISRC" }
                : {
                    value: `TRK-${String(track.id).padStart(4, "0")}`,
                    kind: "Track",
                  }
            }
            eyebrow={
              <TrackRunningOrder
                projectId={projectId}
                collectionId={collectionId}
                trackId={trackId}
                siblings={siblingTracks}
              />
            }
            title={
              <InlineTitleEditor
                value={track.title}
                entityType="track"
                entityId={trackId}
                fieldName="title"
              />
            }
            byline={
              <>
                <TrackArtists
                  trackId={trackId}
                  artists={track.artists ?? []}
                  vocabulary={
                    canEdit ? getProjectArtists(projectId) : undefined
                  }
                />
                <NowPlayingFlag
                  owner={{ kind: "track", id: trackId }}
                  projectId={projectId}
                />
                {track.explicit && (
                  <StatusChip flag colour="var(--ink-soft)">
                    Explicit
                  </StatusChip>
                )}
                {archived && <ArchivedFlag />}
                {archived && canEdit && <UnarchiveAction {...trackRef} />}
                <PinButton kind="track" id={trackId} title={track.title} />
              </>
            }
          >
            <TrackAudioSection
              trackId={trackId}
              title={track.title}
              artists={track.artists}
              hasSets={track.studio.sessionCount > 0}
            />
          </Masthead>
          {/* The listening block above carries the page, so the paperwork
            below starts a section's gap further down than its own rhythm. */}
          <div className={cn(BODY, "pt-11 stack:pt-0")}>
            <SectionFold>
              <PageSections
                order={shell.entityPageSections.track}
                sections={{
                  overview: (
                    <EmptySection
                      label={"NOTES"}
                      empty={isBlankStoredDocument(track.notes)}
                      add={canEdit ? "Notes" : undefined}
                    >
                      <section className={"min-w-0"}>
                        <Description
                          entityType="track"
                          entityId={track.id}
                          fieldName="notes"
                          text={track.notes ? JSON.stringify(track.notes) : ""}
                          label="NOTES"
                        />
                      </section>
                    </EmptySection>
                  ),
                  lyrics: track.note ? (
                    <Suspense fallback={<TrackLyricsFallback />}>
                      <TrackLyrics trackId={trackId} note={track.note} />
                    </Suspense>
                  ) : (
                    <LyricsProvider>
                      <TrackLyricsEditor
                        trackId={trackId}
                        note={null}
                        author={null}
                      />
                    </LyricsProvider>
                  ),
                  relations: (
                    <TrackRelationsSection
                      trackId={trackId}
                      relations={track.relations}
                    />
                  ),
                  attachments: (
                    <EmptySection
                      label={"ATTACHMENTS"}
                      empty={attachments.length === 0}
                      add={canEdit ? "Attachment" : undefined}
                    >
                      <section>
                        <SectionHead>ATTACHMENTS</SectionHead>
                        <AttachmentList
                          attachments={attachments}
                          attachTo={"track"}
                          parentId={trackId}
                          trackId={trackId}
                        />
                      </section>
                    </EmptySection>
                  ),
                  comments: (
                    <Suspense
                      fallback={
                        <CommentSectionFallback
                          prominence="primary"
                          withTabs={track.audios.length > 0}
                        />
                      }
                    >
                      <TrackCommentSection
                        trackId={trackId}
                        trackTitle={track.title}
                        artists={track.artists ?? []}
                      />
                    </Suspense>
                  ),
                  add: (
                    <>
                      {track.studio.sessionCount === 0 && canEdit && (
                        <EmptySection
                          label="STUDIO / DAW"
                          empty
                          addControl={<TrackStudioEmptyControl />}
                        >
                          {null}
                        </EmptySection>
                      )}
                      <AddLine label={"Add to this track"} />
                    </>
                  ),
                  activity: (
                    <Suspense fallback={<ActivityFeedFallback />}>
                      <ActivityFeed
                        projectId={projectId}
                        entityType="track"
                        entityId={trackId}
                        limit={15}
                      />
                    </Suspense>
                  ),
                }}
              />
            </SectionFold>
          </div>
          {/* Non-visual portal drawer host: stays out of normal document flow. */}
          <Suspense fallback={null}>
            <TrackStudioDrawerHost
              projectId={projectId}
              trackId={trackId}
              collectionId={collectionId}
              trackTitle={track.title}
              studio={track.studio}
              canEdit={canEdit}
              viewerId={viewerId}
            />
          </Suspense>
          {/* Inside the provider so the rail's loudness block follows the
            version picked in the masthead. */}
          <RightSideBlur
            more={
              <>
                <RailBlock grid={canEdit}>
                  <div>
                    <RailLabel>PRIORITY</RailLabel>
                    <TrackPrioritySection
                      trackId={trackId}
                      level={track.priority}
                      levels={priorityLevels}
                    />
                  </div>
                  {canEdit && (
                    <TrackExplicitToggle
                      trackId={trackId}
                      explicit={track.explicit}
                    />
                  )}
                </RailBlock>
                <DetectedMeta
                  trackId={trackId}
                  ownKey={{ tonic: track.keyTonic, scale: track.keyScale }}
                  ownBpm={track.bpm}
                  typed={{
                    key: track.rootNote !== null || track.scale !== null,
                    bpm: track.tempo !== null,
                  }}
                  detectedKey={track.primaryAudio?.musicalKey ?? null}
                  keyConfidence={track.primaryAudio?.keyConfidence ?? null}
                  detectedBpm={track.primaryAudio?.bpm ?? null}
                  bpmConfidence={track.primaryAudio?.bpmConfidence ?? null}
                />
                {(canEdit || track.labels.length > 0) && (
                  <RailBlock>
                    <TrackLabelsSection
                      projectId={projectId}
                      trackId={trackId}
                      labels={track.labels}
                      projectLabels={projectLabels}
                    />
                  </RailBlock>
                )}
                {track.audios.length > 0 && (
                  <>
                    <RailBlock>
                      <TrackLoudness trackId={trackId} />
                    </RailBlock>
                    <RailBlock>
                      <TrackSpectrum trackId={trackId} />
                    </RailBlock>
                  </>
                )}
                <TrackWorkHeatmap projectId={projectId} trackId={trackId} />
                <RailBlock>
                  <InlinePropertyEditor
                    label="RELEASE DATE"
                    value={track.releaseDate || undefined}
                    displayValue={
                      track.releaseDate
                        ? format.date(track.releaseDate)
                        : undefined
                    }
                    hint={
                      track.releaseDate
                        ? releasePhrase(track.releaseDate, format.timeZone)
                            .label
                        : undefined
                    }
                    type="date"
                    entityType="track"
                    entityId={trackId}
                    fieldName="releaseDate"
                  />
                </RailBlock>
                <RailBlock grid>
                  <InlinePropertyEditor
                    label="ISRC"
                    value={track.isrc || undefined}
                    type="text"
                    entityType="track"
                    entityId={trackId}
                    fieldName="isrc"
                    placeholder="e.g. US-ABC-12-34567"
                    hint={releaseCodeWarning("isrc", track.isrc)}
                  />
                  <InlinePropertyEditor
                    label="ISWC"
                    value={track.iswc || undefined}
                    type="text"
                    entityType="track"
                    entityId={trackId}
                    fieldName="iswc"
                    placeholder="e.g. T-034.524.680-1"
                    hint={releaseCodeWarning("iswc", track.iswc)}
                  />
                </RailBlock>
                <CustomFieldsBlock
                  fields={customFields}
                  values={track.fields}
                  entityType="track"
                  entityId={trackId}
                  format={format}
                />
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
                {canEdit && (
                  <RailBlock>
                    <LifecycleRailActions {...trackRef} archived={archived} />
                  </RailBlock>
                )}
              </>
            }
          >
            <RailIdentity
              title={track.title}
              subtitle={railSubtitle}
              action={<RailCollapseButton />}
            />
            <RailBlock>
              <RailLabel>STATUS</RailLabel>
              <StatusDropdown
                statuses={statusProm}
                targetId={trackId}
                targetKind={"track"}
                className={"w-full"}
                current={track.status}
                variant={"icon-title"}
              />
            </RailBlock>
            <TrackStudioRailBlock studio={track.studio} />
            {(canEdit || (track.collections?.length ?? 0) > 0) && (
              <RailBlock>
                <RailLabel
                  action={
                    canEdit ? (
                      <LinkToDialog
                        targetKind="track"
                        targetId={trackId}
                        defaultTab="collection"
                        linkedCollectionIds={track.collections?.map(
                          (c) => c.id
                        )}
                      />
                    ) : undefined
                  }
                >
                  COLLECTIONS
                </RailLabel>
                <TrackCollections
                  projectId={projectId}
                  trackId={trackId}
                  title={track.title}
                  collections={(track.collections ?? []).map(
                    ({ id, title }) => ({
                      id,
                      title,
                    })
                  )}
                  viaCollectionId={collectionId}
                />
              </RailBlock>
            )}
            {canEdit && (
              <RailBlock>
                <Suspense fallback={<RailLabel>SHARING</RailLabel>}>
                  <SharingRail
                    entityType="track"
                    entityId={trackId}
                    projectId={projectId}
                  />
                </Suspense>
              </RailBlock>
            )}
          </RightSideBlur>
        </TrackVersionsProvider>
      </EntitySurfaceProvider>
    </ArtProvider>
  );
}
