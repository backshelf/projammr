import {
  getSessionBranches,
  getSessionCommits,
  getSessionDiff,
  getSessionPresence,
  getSessionSaves,
} from "@/actions/sessions";
import { CompareControls } from "@/components/session/CompareControls";
import { ComparingSection } from "@/components/session/ComparingSection";
import { restoreHolderOfSession } from "@/components/session/open-in-daw";
import { HistoryRuler } from "@/components/session/HistoryRuler";
import {
  OlderCommits,
  ShowCheckpointsToggle,
} from "@/components/session/LogControls";
import { SessionBranchGraph } from "@/components/session/SessionBranchGraph";
import { SessionBranchPicker } from "@/components/session/SessionBranchPicker";
import {
  SessionCommitLog,
  SessionSaveLog,
} from "@/components/session/SessionCommitLog";
import { SessionSaveDiffCard } from "@/components/session/SessionSaveDiffCard";
import { resolveSessionHistoryView } from "@/components/session/history-state";
import {
  FIRST_COMMITS,
  MOST_COMMITS,
  resolveBranchName,
} from "@workspace/ui/lib/commit-log";
import { stampOf } from "@workspace/ui/components/session-structure/save-diff-card";
import { Breadcrumbs } from "@/components/layout/Breadcrumbs";
import { dawLabel } from "@/lib/daw";
import { artVarsFromArtwork } from "@/lib/art";
import {
  cachedCollection,
  cachedProject,
  cachedSession,
} from "@/lib/server-data";
import { cachedFormatters } from "@/lib/formatters";
import { createBreadcrumbs, hrefFromParsedRoute } from "@/lib/utils";
import { pluralizeCount } from "@workspace/session-diff/format";
import { searchParam, type RouteSearchParams } from "@/modules/route-module";
import type { SessionSave } from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";
import { ReadErrorState } from "@/components/feedback/ReadErrorState";
import { loaded, loadedInProject, redirectIfUnauthorized } from "@/lib/loaded";
import { roleSatisfies } from "@/lib/roles";
import { PageHead } from "@workspace/ui/components/layout/page-head";
import { SectionHead } from "@workspace/ui/components/layout/section-head";
import { PAGE } from "@workspace/ui/lib/shell";
import { ScrollRoot } from "@workspace/ui/components/layout/scroll-root";
import { redirect } from "next/navigation";

/** The saves the page loads: the ruler and the compare pickers read them. */
const SAVES_LIMIT = 500;

function numberParam(value: string | string[] | undefined): number | undefined {
  const raw = searchParam(value);
  if (raw == null) return undefined;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export default async function SessionHistoryPage({
  projectId,
  collectionId,
  trackId,
  sessionId,
  searchParams,
}: {
  projectId: number;
  collectionId?: number;
  trackId?: number;
  sessionId: number;
  searchParams: RouteSearchParams;
}) {
  const standalone = searchParam(searchParams.standalone) === "1";
  const initialSession = loadedInProject(
    await cachedSession(sessionId),
    projectId,
    { collectionId, trackId }
  );
  if (initialSession.trackId != null && !standalone) {
    const targetTrackHref = hrefFromParsedRoute(
      {
        kind: "track",
        trackId: initialSession.trackId,
        collectionId:
          collectionId ?? initialSession.track?.collections?.[0]?.id,
      },
      projectId
    );
    const qs = new URLSearchParams({
      studio: "history",
      session: String(sessionId),
    });
    for (const key of ["from", "to", "checkpoints", "branch"] as const) {
      const val = searchParam(searchParams[key]);
      if (val != null) qs.set(key, val);
    }
    redirect(`${targetTrackHref}?${qs.toString()}`);
  }

  // "Older commits" asks for the most the page ever shows; anything else is the first thirty.
  const commitLimit =
    numberParam(searchParams.commits) === MOST_COMMITS
      ? MOST_COMMITS
      : FIRST_COMMITS;
  const showCheckpoints = searchParam(searchParams.checkpoints) === "1";
  const requestedBranch = searchParam(searchParams.branch);
  const initialBranch = resolveBranchName({
    requested: requestedBranch,
    currentBranchName: initialSession.currentBranchName,
  });

  const [
    projectResult,
    sessionResult,
    collectionResult,
    branchesResult,
    savesResult,
    initialCommitsResult,
    allCommitsResult,
    presenceResult,
    format,
  ] = await Promise.all([
    cachedProject(projectId),
    cachedSession(sessionId),
    collectionId ? cachedCollection(collectionId) : undefined,
    getSessionBranches(sessionId),
    getSessionSaves(sessionId, SAVES_LIMIT),
    getSessionCommits(sessionId, { branch: initialBranch, limit: commitLimit }),
    getSessionCommits(sessionId, { limit: commitLimit }),
    getSessionPresence(sessionId),
    cachedFormatters(projectId),
  ]);

  const project = loaded(projectResult);
  const session = loadedInProject(sessionResult, projectId, {
    collectionId,
    trackId,
  });
  const collection = collectionResult
    ? loadedInProject(collectionResult, projectId)
    : undefined;
  if (isActionError(branchesResult)) redirectIfUnauthorized(branchesResult);
  if (isActionError(savesResult)) redirectIfUnauthorized(savesResult);
  if (isActionError(allCommitsResult)) redirectIfUnauthorized(allCommitsResult);
  const branchesError = isActionError(branchesResult)
    ? branchesResult.error
    : null;
  const branches = isActionError(branchesResult) ? [] : branchesResult;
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
          limit: commitLimit,
        })
      : initialCommitsResult;
  if (isActionError(commitsResult)) redirectIfUnauthorized(commitsResult);

  const track = session.track ?? undefined;
  const savesError = isActionError(savesResult) ? savesResult.error : null;
  const commitsError = isActionError(commitsResult)
    ? commitsResult.error
    : null;
  const historyError = commitsError ?? savesError;
  const saves: SessionSave[] = isActionError(savesResult) ? [] : savesResult;
  const commits = isActionError(commitsResult) ? [] : commitsResult;
  const allCommits = isActionError(allCommitsResult) ? [] : allCommitsResult;
  const renderedAt = new Date().toISOString();
  const restoreHolder = restoreHolderOfSession(presenceResult);
  const canEdit = roleSatisfies(project.role, "editor");

  const {
    toId,
    fromId,
    toSave,
    fromSave,
    toHasMeta,
    comparable,
    deepDiffRefs,
    entries,
    uncommitted,
    hasCheckpoints,
    showBranchGraph,
    compareOptions,
    rulerCommits,
    rulerSaves,
  } = resolveSessionHistoryView({
    saves,
    commits,
    allCommits,
    activeBranch,
    branches,
    capabilities: session.dawCapabilities,
    toId: numberParam(searchParams.to),
    fromId: numberParam(searchParams.from),
    showCheckpoints,
    format,
  });

  const compareDiffResult =
    toSave && toHasMeta
      ? await getSessionDiff(sessionId, {
          from: comparable && fromSave ? `save:${fromSave.id}` : undefined,
          to: `save:${toSave.id}`,
        })
      : null;
  const compareDiff =
    compareDiffResult && !isActionError(compareDiffResult)
      ? compareDiffResult
      : null;

  const historyHref = hrefFromParsedRoute(
    { kind: "session-history", sessionId, trackId, collectionId },
    projectId
  );

  // The address as the page is shown, so a compare link keeps what the page
  // was opened with (`commits`, `checkpoints`) and swaps only `from` and `to`.
  const shownQuery = new URLSearchParams();
  for (const [name, value] of Object.entries(searchParams)) {
    for (const part of [value ?? []].flat()) shownQuery.append(name, part);
  }
  const shownHref =
    shownQuery.size > 0 ? `${historyHref}?${shownQuery}` : historyHref;

  const { history } = session;
  const lede = (() => {
    if (history.saves === 0) return "No saves yet.";
    const stats = [
      history.commits > 0 ? pluralizeCount(history.commits, "commit") : null,
      pluralizeCount(history.saves, "save"),
      history.machines > 0 ? pluralizeCount(history.machines, "machine") : null,
      history.firstSeenAt != null
        ? `first seen ${format.date(history.firstSeenAt)}`
        : null,
      history.timeInSet > 0
        ? `${format.timeInSet(history.timeInSet)} in the set`
        : null,
    ]
      .filter(Boolean)
      .join(" · ");
    return stats;
  })();

  const marked = { from: fromId, to: toId };

  return (
    <ScrollRoot className={PAGE}>
      <PageHead
        crumbs={
          <Breadcrumbs
            crumbs={[
              ...createBreadcrumbs(project, { collection, track, session }),
              { label: "History", href: historyHref },
            ]}
          />
        }
        title={session.name}
        lede={lede}
        action={
          (branches.length > 0 || hasCheckpoints) && (
            <div className="flex flex-wrap items-center gap-2">
              {branches.length > 0 && (
                <SessionBranchPicker
                  branches={branches}
                  value={activeBranchName}
                  now={renderedAt}
                />
              )}
              {hasCheckpoints && (
                <ShowCheckpointsToggle shown={showCheckpoints} />
              )}
            </div>
          )
        }
      />
      {history.saves > 0 && (
        // The ruler's marks take the session's own colour, as the compare does.
        <div style={artVarsFromArtwork(session.artwork)}>
          <HistoryRuler
            commits={rulerCommits}
            saves={rulerSaves}
            marked={marked}
            historyHref={shownHref}
            now={renderedAt}
          />
        </div>
      )}
      {branchesError !== null ? (
        <section>
          <SectionHead>BRANCHES</SectionHead>
          <ReadErrorState
            variant="compact"
            title="Couldn't load session branches."
            detail="Retry when your connection stabilizes."
          />
        </section>
      ) : (
        showBranchGraph && (
          <section style={artVarsFromArtwork(session.artwork)}>
            <SectionHead count={branches.length || undefined}>
              BRANCHES
            </SectionHead>
            <SessionBranchGraph
              commits={allCommits}
              branches={branches}
              activeBranch={activeBranchName}
              marked={marked}
              historyHref={shownHref}
              now={renderedAt}
            />
          </section>
        )
      )}
      {toSave && compareDiff && (
        // Lit by the session's own artwork, as the session page is, so the
        // additions read in its colour.
        <ComparingSection
          compareKey={`${fromSave?.id ?? "first"}:${toSave.id}`}
          style={artVarsFromArtwork(session.artwork)}
        >
          <SessionSaveDiffCard
            sessionId={sessionId}
            fromRef={deepDiffRefs?.from ?? null}
            toRef={deepDiffRefs?.to ?? null}
            wireDiff={compareDiff}
            saves={{
              before: comparable && fromSave ? stampOf(fromSave) : null,
              after: stampOf(toSave),
            }}
            daw={dawLabel(session, compareDiff.dawVersion ?? toSave.dawVersion)}
            asOf={renderedAt}
            controlsKey={`${fromSave?.id ?? "first"}:${toSave.id}`}
            defaultMode="changes"
            when={
              <CompareControls
                options={compareOptions}
                fromId={fromId}
                toId={toId}
              />
            }
          />
        </ComparingSection>
      )}
      {(history.saves > 0 || historyError != null) && (
        <section>
          <SectionHead>LOG</SectionHead>
          {historyError != null ? (
            <ReadErrorState
              variant="compact"
              title="Couldn't load session history."
              detail={historyError}
            />
          ) : commits.length === 0 ? (
            <>
              <p className="mb-3 text-small text-ink-soft">
                Every save is here. Name one with dit to make it a commit.
              </p>
              <SessionSaveLog
                saves={uncommitted}
                historyHref={shownHref}
                retentionDays={session.history.contentRetentionDays}
                format={format}
                marked={marked}
              />
            </>
          ) : (
            <>
              <SessionCommitLog
                entries={entries}
                uncommitted={uncommitted}
                historyHref={shownHref}
                canEdit={canEdit}
                restoreOn={restoreHolder?.name ?? null}
                retentionDays={session.history.contentRetentionDays}
                format={format}
                marked={marked}
              />
              <OlderCommits shown={commits.length} limit={commitLimit} />
            </>
          )}
        </section>
      )}
    </ScrollRoot>
  );
}
