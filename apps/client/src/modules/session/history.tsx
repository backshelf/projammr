import {
  getSessionBranches,
  getSessionCommits,
  getSessionPresence,
  getSessionSaves,
} from "@/actions/sessions";
import { CompareControls } from "@/components/session/CompareControls";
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
import {
  buildCommits,
  FIRST_COMMITS,
  foldLog,
  knownSaves,
  MOST_COMMITS,
  resolveBranchName,
  savesForBranch,
  uncommittedSaves,
} from "@workspace/ui/lib/commit-log";
import { stampOf } from "@workspace/ui/components/session-structure/save-diff-card";
import { Breadcrumbs } from "@/components/layout/Breadcrumbs";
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
import type { SaveMeta, SessionSave } from "@workspace/api/api";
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

  // Include saves from all active branches so cross-branch `?from=&to=` diffs resolve.
  const known = knownSaves(saves, [...commits, ...allCommits]);
  const branchSaves = savesForBranch(saves, activeBranch);
  const byId = new Map(known.map((save, index) => [save.id, index]));

  // An id that names no save of this session that was loaded is dropped
  // rather than trusted, so a stale or hand-edited link degrades to the plain
  // page instead of a broken compare.
  let toId = numberParam(searchParams.to);
  if (toId != null && !byId.has(toId)) toId = undefined;
  let fromId = numberParam(searchParams.from);
  if (fromId != null && !byId.has(fromId)) fromId = undefined;

  // `to` alone — or a `from` that is not actually older than `to` — falls
  // back to the save right before it, the next entry down in a newest-first
  // list.
  if (toId != null) {
    const toIndex = byId.get(toId)!;
    if (fromId != null && byId.get(fromId)! <= toIndex) fromId = undefined;
    if (fromId == null) fromId = known[toIndex + 1]?.id;
  }

  const toSave = toId != null ? known[byId.get(toId)!] : undefined;
  const fromSave = fromId != null ? known[byId.get(fromId)!] : undefined;

  const beforeMeta = (fromSave?.meta as SaveMeta | null | undefined) ?? null;
  const toMeta = (toSave?.meta as SaveMeta | null | undefined) ?? null;
  const comparable = beforeMeta != null;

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

  const logCommits = buildCommits({
    commits,
    saves: branchSaves,
    capabilities: session.dawCapabilities,
    format,
  });
  const entries = foldLog(logCommits, showCheckpoints);
  const uncommitted = uncommittedSaves({
    commits,
    saves: branchSaves,
    branchId: activeBranch?.id,
    capabilities: session.dawCapabilities,
    format,
  });
  const hasCheckpoints = logCommits.some(
    (commit) => commit.kind === "checkpoint"
  );
  const showBranchGraph =
    allCommits.length > 0 &&
    (branches.length > 1 ||
      new Set(allCommits.map((commit) => commit.branch)).size > 1);

  const marked = { from: fromId, to: toId };

  // Name each commit's save across all loaded branches so cross-branch pickers stay clear.
  const allLogCommits = buildCommits({
    commits: allCommits,
    saves,
    capabilities: session.dawCapabilities,
    format,
  });
  const commitOfSave = new Map(
    [...allLogCommits, ...logCommits].map((c) => [c.saveId, c])
  );
  const compareOptions = known.map((save) => {
    const when = format.dateTime(save.fileUpdatedAt);
    const named = commitOfSave.get(save.id);
    const branchTag =
      showBranchGraph && (named?.branch ?? save.branch)
        ? ` (${named?.branch ?? save.branch})`
        : "";
    return {
      id: save.id,
      label: named
        ? `${when} · ${named.message}${branchTag}`
        : `${when}${branchTag}`,
    };
  });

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
            commits={logCommits.map(
              ({
                id,
                kind,
                message,
                authorName,
                machineName,
                committedAt,
                saveId,
                baselineSaveId,
              }) => ({
                id,
                kind,
                message,
                authorName,
                machineName,
                committedAt,
                saveId,
                baselineSaveId,
              })
            )}
            saves={branchSaves.map(({ id, fileUpdatedAt, machineName }) => ({
              id,
              fileUpdatedAt,
              machineName,
            }))}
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
      {toSave && toMeta && (
        // Lit by the session's own artwork, as the session page is, so the
        // additions read in its colour.
        <div style={artVarsFromArtwork(session.artwork)}>
          <SectionHead>COMPARING</SectionHead>
          <SessionSaveDiffCard
            sessionId={sessionId}
            fromRef={comparable && fromSave ? `save:${fromSave.id}` : null}
            toRef={comparable && fromSave ? `save:${toSave.id}` : null}
            beforeMeta={beforeMeta}
            afterMeta={toMeta}
            capabilities={session.dawCapabilities}
            saves={{
              before: comparable && fromSave ? stampOf(fromSave) : null,
              after: stampOf(toSave),
            }}
            daw={toMeta.dawVersion ?? session.dawName ?? session.daw}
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
        </div>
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
