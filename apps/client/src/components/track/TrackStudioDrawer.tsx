"use client";

import { setSessionMain } from "@/actions/sessions";
import { TRACK_STUDIO_SCOPE } from "@/components/commands/entity";
import { useCommandScope } from "@/components/commands/provider";
import { useOpenDeepLink } from "@/components/deep-link/DeepLinkProvider";
import { ApiDownloadLink } from "@/components/download/ApiDownloadLink";
import { AppLink } from "@/components/navigation/AppLink";
import { SessionPicker } from "@/components/product-linking/pickers";
import { LastPushLine } from "@/components/repo/LastPush";
import { CompareControls } from "@/components/session/CompareControls";
import { HistoryRuler } from "@/components/session/HistoryRuler";
import { ShowCheckpointsToggle } from "@/components/session/LogControls";
import { OpenInDawButton } from "@/components/session/OpenInDawButton";
import { SessionBranchGraph } from "@/components/session/SessionBranchGraph";
import { SessionBranchPicker } from "@/components/session/SessionBranchPicker";
import {
  SessionCommitLog,
  SessionSaveLog,
} from "@/components/session/SessionCommitLog";
import { SessionSamples } from "@/components/session/SessionSamples";
import { resolveBranchSessionView } from "@/components/session/branch-state";
import {
  holderOfSession,
  openInDawTarget,
  restoreHolderOfSession,
} from "@/components/session/open-in-daw";
import { useSessionCompareDiff } from "@/components/session/use-session-compare-diff";
import { useSessionDeepDiff } from "@/components/session/use-session-deep-diff";
import {
  registerTrackStudioActions,
  useTrackStudioRepoHolder,
} from "@/components/track/track-studio-bridge";
import {
  extractDevices,
  notePreview,
  parseTab,
  type StudioTab,
} from "@/components/track/track-studio-devices";
import {
  removeTrackSession,
  renameSession,
  trackSessionsChanged,
  unlinkSessionFromTrack,
} from "@/entities/mutations";
import { useMutate } from "@/hooks/use-mutate";
import { useParamWriter } from "@/hooks/use-param-writer";
import { onInvalidated } from "@/lib/mutation";
import {
  clientGetProjectSamples,
  clientGetSession,
  clientGetSessionBranches,
  clientGetSessionCommits,
  clientGetSessionPresence,
  clientGetSessionSaves,
  clientGetTrackRepos,
  clientGetTrackSessions,
} from "@/lib/client-api";
import { dawCanReport, structureEmptyLabel } from "@/lib/daw";
import { pluginsPageHref } from "@/lib/plugins-graph";
import { useFeedbackPolicy, useShellPolicy } from "@/lib/policies/provider";
import { confirmPolicy } from "@/lib/policies/shell";
import { hrefFromParsedRoute, mediaDownloadUrl } from "@/lib/utils";
import {
  Check,
  ChevronDown,
  DotsHorizontal,
  ExternalLink,
  Link as LinkIcon,
  LinkOff,
  Pencil,
  Plus,
  Star,
  StarFilled,
  Trash,
} from "@backshelf/icons";
import type {
  GetSession,
  GetTrack,
  MachinePresence,
  Repo,
  SampleUsage,
  SaveMeta,
  Session,
  SessionCommit,
  SessionSave,
} from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@workspace/ui/components/alert-dialog";
import { Button } from "@workspace/ui/components/button";
import {
  Collapsible,
  CollapsibleChevron,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@workspace/ui/components/collapsible";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@workspace/ui/components/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@workspace/ui/components/dropdown-menu";
import { useFormat } from "@workspace/ui/components/format-provider";
import { IconButton } from "@workspace/ui/components/icon-button";
import { Input } from "@workspace/ui/components/input";
import { MetadataItem } from "@workspace/ui/components/layout/metadata-item";
import {
  Row,
  RowMain,
  RowMeta,
  RowTitle,
  Rows,
} from "@workspace/ui/components/layout/rows";
import { SectionHead } from "@workspace/ui/components/layout/section-head";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@workspace/ui/components/select";
import {
  SaveDiffCard,
  stampOf,
} from "@workspace/ui/components/session-structure/save-diff-card";
import {
  SaveDiffControls,
  SaveDiffModeSwitch,
  SaveDiffStepper,
} from "@workspace/ui/components/session-structure/save-diff-controls";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@workspace/ui/components/sheet";
import { Spinner } from "@workspace/ui/components/spinner";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@workspace/ui/components/tabs";
import { useIsMobile } from "@workspace/ui/hooks/use-mobile";
import {
  buildCommits,
  commitLabelsBySaveId,
  FIRST_COMMITS,
  foldLog,
  knownSaves,
  type LogEntry,
  MOST_COMMITS,
  resolveBranchName,
  savesForBranch,
  type SessionBranch,
  uncommittedSaves,
} from "@workspace/ui/lib/commit-log";
import { LABEL } from "@workspace/ui/lib/shell";
import { cn } from "@workspace/ui/lib/utils";
import { changedTrackCount } from "@workspace/session-diff";
import { pluralizeCount } from "@workspace/session-diff/format";
import { usePathname, useSearchParams } from "next/navigation";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
} from "react";
import { toast } from "sonner";

const HISTORY_SAVES_LIMIT = 500;
const OVERVIEW_SAVES_LIMIT = 100;
const EMPTY_SAVES: SessionSave[] = [];
const EMPTY_COMMITS: SessionCommit[] = [];
const EMPTY_BRANCHES: SessionBranch[] = [];
const EMPTY_PRESENCE: MachinePresence[] = [];
const EMPTY_ENTRIES: LogEntry[] = [];

type SessionFetchState =
  | {
      sessionId: number;
      status: "ok";
      detail: GetSession;
      presence: MachinePresence[];
    }
  | {
      sessionId: number;
      status: "error";
      presence: MachinePresence[];
    };

function TrackStudioScope({ open }: { open: boolean }) {
  useCommandScope(TRACK_STUDIO_SCOPE, undefined, open);
  return null;
}

export function TrackStudioDrawer({
  projectId,
  trackId,
  collectionId,
  trackTitle,
  studio,
  canEdit,
  viewerId,
}: {
  projectId: number;
  trackId: number;
  collectionId?: number;
  trackTitle: string;
  studio: GetTrack["studio"];
  canEdit: boolean;
  viewerId: string | null;
}) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { write } = useParamWriter({ shallow: true });
  const mutate = useMutate();
  const isMobile = useIsMobile();
  const format = useFormat();
  const shell = useShellPolicy();
  const feedback = useFeedbackPolicy();
  const openDeepLink = useOpenDeepLink();

  const studioTab = parseTab(searchParams.get("studio"));
  const open = studioTab !== null;
  const activeTab: StudioTab = studioTab ?? "overview";

  const requestedSessionId = Number(searchParams.get("session"));
  const activeSessionId =
    Number.isInteger(requestedSessionId) && requestedSessionId > 0
      ? requestedSessionId
      : (studio.mainSession?.id ?? null);

  const fromId = Number(searchParams.get("from")) || undefined;
  const toIdParam = Number(searchParams.get("to")) || undefined;
  const showCheckpoints = searchParams.get("checkpoints") === "1";
  const requestedBranch = searchParams.get("branch");

  const [sessionsList, setSessionsList] = useState<Session[] | null>(null);
  const [sessionFetch, setSessionFetch] = useState<SessionFetchState | null>(
    null
  );
  const [sessionRetrySeq, setSessionRetrySeq] = useState(0);
  const [branches, setBranches] = useState<SessionBranch[]>([]);
  const [loadedBranchesFor, setLoadedBranchesFor] = useState<number | null>(
    null
  );
  const [overviewSaves, setOverviewSaves] = useState<SessionSave[]>([]);
  const [overviewCommits, setOverviewCommits] = useState<SessionCommit[]>([]);
  const [historySaves, setHistorySaves] = useState<SessionSave[]>([]);
  const [historyCommits, setHistoryCommits] = useState<SessionCommit[]>([]);
  const [allBranchCommitsState, setAllBranchCommitsState] = useState<{
    sessionId: number;
    commits: SessionCommit[];
  } | null>(null);
  const [repos, setRepos] = useState<Repo[] | null>(null);
  const [projectSamples, setProjectSamples] = useState<
    SampleUsage[] | undefined
  >(undefined);
  const [loadedOverview, setLoadedOverview] = useState<{
    sessionId: number;
    branch: string;
  } | null>(null);
  const loadedOverviewRef = useRef<{
    sessionId: number;
    branch: string;
  } | null>(null);
  const [loadedHistory, setLoadedHistory] = useState<{
    sessionId: number;
    branch: string;
  } | null>(null);
  const loadedHistoryRef = useRef<{
    sessionId: number;
    branch: string;
  } | null>(null);
  const [loadedGearFor, setLoadedGearFor] = useState<number | null>(null);
  const [linkDialogOpen, setLinkDialogOpen] = useState(false);
  const [editDialogOpen, setEditDialogOpen] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [editName, setEditName] = useState("");
  const [notesOpen, setNotesOpen] = useState(false);
  const [builtinsOpen, setBuiltinsOpen] = useState(false);
  const [nowIso, setNowIso] = useState(() => new Date().toISOString());
  const [, startTransition] = useTransition();

  const closeDrawer = useCallback(() => {
    write({
      studio: null,
      session: null,
      branch: null,
      from: null,
      to: null,
      checkpoints: null,
    });
  }, [write]);

  const openStudio = useCallback(
    (tab: StudioTab = "overview") => {
      write({
        studio: tab,
        session: activeSessionId != null ? String(activeSessionId) : null,
      });
    },
    [write, activeSessionId]
  );

  const activeFetch =
    open &&
    activeSessionId != null &&
    sessionFetch?.sessionId === activeSessionId
      ? sessionFetch
      : null;
  const session = activeFetch?.status === "ok" ? activeFetch.detail : null;
  const sessionLoadError = activeFetch?.status === "error";
  const presence = activeFetch?.presence ?? EMPTY_PRESENCE;
  const sessionBranches =
    open && activeSessionId != null && loadedBranchesFor === activeSessionId
      ? branches
      : EMPTY_BRANCHES;
  const activeBranchName = useMemo(
    () =>
      resolveBranchName({
        requested: requestedBranch,
        currentBranchName: session?.currentBranchName,
        branches: sessionBranches,
      }),
    [requestedBranch, session?.currentBranchName, sessionBranches]
  );
  const activeBranch = useMemo(
    () => sessionBranches.find((branch) => branch.name === activeBranchName),
    [sessionBranches, activeBranchName]
  );

  const mainSessionId = studio.mainSession?.id ?? null;
  const mainRepoId = studio.mainSession?.repoId ?? null;
  const railHolder = useTrackStudioRepoHolder(mainRepoId);
  const holder = useMemo(() => holderOfSession(presence), [presence]);
  const mainHolder =
    activeSessionId === mainSessionId &&
    sessionFetch?.sessionId === mainSessionId
      ? holder
      : railHolder;
  const restoreHolder = useMemo(
    () => restoreHolderOfSession(presence),
    [presence]
  );
  const mainTarget = useMemo(() => {
    if (mainSessionId == null) return null;
    const branch =
      activeSessionId === mainSessionId ? activeBranchName : undefined;
    const { href } = openInDawTarget(mainSessionId, mainHolder, branch);
    return href ? () => openDeepLink(href) : null;
  }, [
    mainSessionId,
    activeSessionId,
    activeBranchName,
    mainHolder,
    openDeepLink,
  ]);

  useEffect(() => {
    return registerTrackStudioActions({
      openStudio: () => openStudio("overview"),
      openInDaw: mainTarget,
    });
  }, [openStudio, mainTarget]);

  // Zero fetches while closed: load track sessions + active session only when open.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void Promise.all([
      clientGetTrackSessions(trackId),
      clientGetTrackRepos(trackId),
    ]).then(([sessRes, reposRes]) => {
      if (cancelled) return;
      if (!isActionError(sessRes)) setSessionsList(sessRes);
      if (!isActionError(reposRes)) setRepos(reposRes);
    });
    return () => {
      cancelled = true;
    };
  }, [open, trackId]);

  useEffect(() => {
    if (!open || activeSessionId == null) return;
    let cancelled = false;
    void Promise.all([
      clientGetSession(activeSessionId),
      clientGetSessionPresence(activeSessionId),
      clientGetSessionBranches(activeSessionId),
    ])
      .then(([detailRes, presenceRes, branchesRes]) => {
        if (cancelled) return;
        if (isActionError(detailRes)) {
          setSessionFetch({
            sessionId: activeSessionId,
            status: "error",
            presence: presenceRes,
          });
        } else {
          setSessionFetch({
            sessionId: activeSessionId,
            status: "ok",
            detail: detailRes,
            presence: presenceRes,
          });
        }
        setBranches(isActionError(branchesRes) ? EMPTY_BRANCHES : branchesRes);
        setLoadedBranchesFor(activeSessionId);
        setNowIso(new Date().toISOString());
      })
      .catch(() => {
        if (cancelled) return;
        setSessionFetch({
          sessionId: activeSessionId,
          status: "error",
          presence: EMPTY_PRESENCE,
        });
      });
    return () => {
      cancelled = true;
    };
  }, [open, activeSessionId, sessionRetrySeq]);

  const retryLoadSession = useCallback(() => {
    setSessionFetch(null);
    setSessionRetrySeq((seq) => seq + 1);
  }, []);

  const needFullHistory = activeTab === "history";
  const overviewSavesLimit = requestedBranch?.trim() ? OVERVIEW_SAVES_LIMIT : 8;

  // Load saves and branch commits in parallel with session detail / branches.
  // Overview loads 8 saves with full `meta` on the default branch (100 when a
  // specific branch is requested) for `resolveBranchSessionView`; History loads
  // up to 500 slim saves and commits without `meta` (carrying server-computed
  // summary chips) into separate state so switching back to Overview keeps
  // full metadata without re-fetching.
  useEffect(() => {
    if (!open || activeSessionId == null) return;
    if (needFullHistory) {
      const prevLoaded = loadedHistoryRef.current;
      if (
        prevLoaded?.sessionId === activeSessionId &&
        prevLoaded.branch === activeBranchName
      ) {
        return;
      }

      let cancelled = false;
      void Promise.all([
        clientGetSessionSaves(activeSessionId, HISTORY_SAVES_LIMIT),
        clientGetSessionCommits(activeSessionId, {
          branch: activeBranchName,
          limit: MOST_COMMITS,
        }),
      ]).then(([savesRes, commitsRes]) => {
        if (cancelled) return;
        const latestLoaded = loadedHistoryRef.current;
        setHistorySaves((prev) =>
          !isActionError(savesRes)
            ? savesRes
            : latestLoaded?.sessionId === activeSessionId
              ? prev
              : EMPTY_SAVES
        );
        setHistoryCommits((prev) =>
          !isActionError(commitsRes)
            ? commitsRes
            : latestLoaded?.sessionId === activeSessionId &&
                latestLoaded.branch === activeBranchName
              ? prev
              : EMPTY_COMMITS
        );
        const nextLoaded = {
          sessionId: activeSessionId,
          branch: activeBranchName,
        };
        loadedHistoryRef.current = nextLoaded;
        setLoadedHistory(nextLoaded);
      });
      return () => {
        cancelled = true;
      };
    }

    const prevLoaded = loadedOverviewRef.current;
    if (
      prevLoaded?.sessionId === activeSessionId &&
      prevLoaded.branch === activeBranchName
    ) {
      return;
    }

    let cancelled = false;
    const isRequestedBranch = Boolean(requestedBranch?.trim());
    void Promise.all([
      clientGetSessionSaves(activeSessionId, overviewSavesLimit, {
        includeMeta: true,
      }),
      clientGetSessionCommits(activeSessionId, {
        branch: activeBranchName,
        limit: FIRST_COMMITS,
        ...(isRequestedBranch ? { includeMeta: true } : {}),
      }),
    ]).then(([savesRes, commitsRes]) => {
      if (cancelled) return;
      const latestLoaded = loadedOverviewRef.current;
      setOverviewSaves((prev) =>
        !isActionError(savesRes)
          ? savesRes
          : latestLoaded?.sessionId === activeSessionId
            ? prev
            : EMPTY_SAVES
      );
      setOverviewCommits((prev) =>
        !isActionError(commitsRes)
          ? commitsRes
          : latestLoaded?.sessionId === activeSessionId &&
              latestLoaded.branch === activeBranchName
            ? prev
            : EMPTY_COMMITS
      );
      const nextLoaded = {
        sessionId: activeSessionId,
        branch: activeBranchName,
      };
      loadedOverviewRef.current = nextLoaded;
      setLoadedOverview(nextLoaded);
    });
    return () => {
      cancelled = true;
    };
  }, [
    open,
    activeSessionId,
    activeBranchName,
    needFullHistory,
    overviewSavesLimit,
    requestedBranch,
  ]);

  // Multi-branch sessions fetch all-branch commits once on History for the branch graph.
  const needAllBranches =
    open &&
    needFullHistory &&
    activeSessionId != null &&
    sessionBranches.length > 1;
  useEffect(() => {
    if (!needAllBranches || activeSessionId == null) return;
    if (allBranchCommitsState?.sessionId === activeSessionId) return;

    let cancelled = false;
    void clientGetSessionCommits(activeSessionId, { limit: MOST_COMMITS }).then(
      (allCommitsRes) => {
        if (cancelled) return;
        setAllBranchCommitsState((prev) => ({
          sessionId: activeSessionId,
          commits: !isActionError(allCommitsRes)
            ? allCommitsRes
            : prev?.sessionId === activeSessionId
              ? prev.commits
              : EMPTY_COMMITS,
        }));
      }
    );
    return () => {
      cancelled = true;
    };
  }, [needAllBranches, activeSessionId, allBranchCommitsState?.sessionId]);

  // Lazy load project samples when Gear & Samples tab opens.
  useEffect(() => {
    if (
      !open ||
      activeTab !== "gear" ||
      activeSessionId == null ||
      loadedGearFor === projectId
    ) {
      return;
    }
    let cancelled = false;
    void clientGetProjectSamples(projectId).then((res) => {
      if (cancelled) return;
      if (!isActionError(res)) setProjectSamples(res);
      setLoadedGearFor(projectId);
    });
    return () => {
      cancelled = true;
    };
  }, [open, activeTab, activeSessionId, projectId, loadedGearFor]);

  const currentHref = useMemo(() => {
    const qs = new URLSearchParams(searchParams.toString());
    return qs.size > 0 ? `${pathname}?${qs.toString()}` : pathname;
  }, [pathname, searchParams]);

  // Refetch track sessions (and the active session's detail if still linked)
  // whenever a studio session mutation invalidates `track-sessions`.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    let requestSeq = 0;

    const unsubscribe = onInvalidated("track-sessions", () => {
      const seq = ++requestSeq;
      void (async () => {
        const sessRes = await clientGetTrackSessions(trackId);
        if (cancelled || seq !== requestSeq || isActionError(sessRes)) return;
        setSessionsList(sessRes);

        if (activeSessionId == null) {
          if (sessRes[0]) {
            write({ session: String(sessRes[0].id) });
          }
          return;
        }

        const stillLinked = sessRes.some((s) => s.id === activeSessionId);
        if (!stillLinked) {
          if (sessRes[0]) {
            write({
              session: String(sessRes[0].id),
              branch: null,
              from: null,
              to: null,
            });
          } else {
            closeDrawer();
          }
          return;
        }

        const detailRes = await clientGetSession(activeSessionId);
        if (cancelled || seq !== requestSeq || isActionError(detailRes)) return;
        setSessionFetch((prev) => ({
          sessionId: activeSessionId,
          status: "ok",
          detail: detailRes,
          presence:
            prev?.sessionId === activeSessionId
              ? prev.presence
              : EMPTY_PRESENCE,
        }));
      })();
    });

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [open, trackId, activeSessionId, write, closeDrawer]);

  const [mutating, setMutating] = useState(false);
  const mutatingRef = useRef(false);

  const handleSetMain = (nextMain: boolean) => {
    if (activeSessionId == null || mutatingRef.current) return;
    mutatingRef.current = true;
    setMutating(true);
    startTransition(async () => {
      try {
        const res = await setSessionMain(activeSessionId, nextMain);
        if (isActionError(res)) {
          toast.error(res.error);
          return;
        }
        await mutate(trackSessionsChanged());
      } finally {
        mutatingRef.current = false;
        setMutating(false);
      }
    });
  };

  const handleUnlink = async () => {
    if (activeSessionId == null || mutatingRef.current) return;
    mutatingRef.current = true;
    setMutating(true);
    try {
      const res = await mutate(unlinkSessionFromTrack(activeSessionId));
      if (isActionError(res)) {
        toast.error(res.error);
        return;
      }
      toast("Unlinked from track");
    } finally {
      mutatingRef.current = false;
      setMutating(false);
    }
  };

  const handleDelete = async () => {
    if (activeSessionId == null || mutatingRef.current) return;
    mutatingRef.current = true;
    setMutating(true);
    try {
      const res = await mutate(removeTrackSession(activeSessionId));
      if (isActionError(res)) {
        toast.error(res.error);
        return;
      }
      toast("Session deleted");
      setDeleteDialogOpen(false);
    } finally {
      mutatingRef.current = false;
      setMutating(false);
    }
  };

  const handleRename = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = editName.trim();
    if (activeSessionId == null || !trimmed || mutatingRef.current) return;
    mutatingRef.current = true;
    setMutating(true);
    try {
      const res = await mutate(renameSession(activeSessionId, trimmed));
      if (isActionError(res)) {
        toast.error(res.error);
        return;
      }
      setEditDialogOpen(false);
    } finally {
      mutatingRef.current = false;
      setMutating(false);
    }
  };

  const loadingSession =
    open && activeSessionId != null && activeFetch === null;
  const overviewReady =
    loadedOverview?.sessionId === activeSessionId &&
    loadedOverview.branch === activeBranchName;
  const historyReady =
    loadedHistory?.sessionId === activeSessionId &&
    loadedHistory.branch === activeBranchName;
  const overviewSessionSaves = overviewReady ? overviewSaves : EMPTY_SAVES;
  const overviewSessionCommits = overviewReady
    ? overviewCommits
    : EMPTY_COMMITS;
  const historySessionSaves = historyReady ? historySaves : EMPTY_SAVES;
  const historySessionCommits = historyReady ? historyCommits : EMPTY_COMMITS;
  const sessionAllCommits = historyReady
    ? sessionBranches.length > 1
      ? allBranchCommitsState?.sessionId === activeSessionId
        ? allBranchCommitsState.commits
        : EMPTY_COMMITS
      : historySessionCommits
    : EMPTY_COMMITS;
  const loadingHistory =
    open &&
    activeTab === "history" &&
    activeSessionId != null &&
    (!historyReady ||
      (sessionBranches.length > 1 &&
        allBranchCommitsState?.sessionId !== activeSessionId));
  const dawDisplayName =
    session?.dawName ??
    session?.daw ??
    studio.mainSession?.dawName ??
    studio.mainSession?.daw ??
    "DAW";

  const branchView = useMemo(() => {
    if (!session) return null;
    return resolveBranchSessionView({
      session,
      activeBranch,
      saves: overviewSessionSaves,
      branchCommits: overviewSessionCommits,
      format,
    });
  }, [
    session,
    activeBranch,
    overviewSessionSaves,
    overviewSessionCommits,
    format,
  ]);

  // 1. Commit log preparation and compare dropdown options (independent of
  //    checkpoint toggle and active compare selection).
  const historyLog = useMemo(() => {
    if (!session) return null;
    const known = knownSaves(historySessionSaves, [
      ...historySessionCommits,
      ...sessionAllCommits,
    ]);
    const branchSaves = savesForBranch(historySessionSaves, activeBranch);
    const byId = new Map(known.map((s, idx) => [s.id, idx]));
    const logCommits = buildCommits({
      commits: historySessionCommits,
      saves: branchSaves,
      capabilities: session.dawCapabilities,
      format,
    });
    const uncommitted = uncommittedSaves({
      commits: historySessionCommits,
      saves: branchSaves,
      branchId: activeBranch?.id,
      capabilities: session.dawCapabilities,
      format,
    });
    const hasCheckpoints = logCommits.some((c) => c.kind === "checkpoint");
    const showBranchGraph =
      sessionAllCommits.length > 0 &&
      (sessionBranches.length > 1 ||
        new Set(sessionAllCommits.map((c) => c.branch)).size > 1);
    const commitOfSave = commitLabelsBySaveId([
      ...sessionAllCommits,
      ...historySessionCommits,
    ]);
    const compareOptions = known.map((s) => {
      const when = format.dateTime(s.fileUpdatedAt);
      const named = commitOfSave.get(s.id);
      const branchTag =
        showBranchGraph && (named?.branch ?? s.branch)
          ? ` (${named?.branch ?? s.branch})`
          : "";
      return {
        id: s.id,
        label: named
          ? `${when} · ${named.message}${branchTag}`
          : `${when}${branchTag}`,
      };
    });
    return {
      known,
      byId,
      branchSaves,
      logCommits,
      uncommitted,
      hasCheckpoints,
      showBranchGraph,
      compareOptions,
    };
  }, [
    session,
    activeBranch,
    sessionBranches.length,
    historySessionSaves,
    historySessionCommits,
    sessionAllCommits,
    format,
  ]);

  // 2. Checkpoint folding (recomputes only when `showCheckpoints` or log changes).
  const logEntries = useMemo(
    () =>
      historyLog
        ? foldLog(historyLog.logCommits, showCheckpoints)
        : EMPTY_ENTRIES,
    [historyLog, showCheckpoints]
  );

  // 3. Active comparison endpoints (recomputes only when `fromId` / `toIdParam` change).
  const compareSelection = useMemo(() => {
    if (!historyLog) return null;
    const { known, byId } = historyLog;
    const toId =
      toIdParam != null && byId.has(toIdParam) ? toIdParam : undefined;
    let resolvedFromId =
      fromId != null && byId.has(fromId) ? fromId : undefined;
    if (toId != null) {
      const toIndex = byId.get(toId)!;
      if (resolvedFromId != null && byId.get(resolvedFromId)! <= toIndex) {
        resolvedFromId = undefined;
      }
      if (resolvedFromId == null) resolvedFromId = known[toIndex + 1]?.id;
    }
    const toSave = toId != null ? known[byId.get(toId)!] : undefined;
    const fromSave =
      resolvedFromId != null ? known[byId.get(resolvedFromId)!] : undefined;
    const toHasMeta = toSave != null && (toSave.hasMeta ?? toSave.meta != null);
    const comparable =
      fromSave != null && (fromSave.hasMeta ?? fromSave.meta != null);
    return {
      toId,
      fromId: resolvedFromId,
      toSave,
      fromSave,
      comparable,
      toHasMeta,
      fromRef: comparable && fromSave ? `save:${fromSave.id}` : undefined,
      toRef: toSave ? `save:${toSave.id}` : undefined,
    };
  }, [historyLog, toIdParam, fromId]);

  const compareDiffState = useSessionCompareDiff({
    sessionId: open && activeTab === "history" ? (session?.id ?? null) : null,
    fromRef: compareSelection?.fromRef,
    toRef: compareSelection?.toRef,
    comparable: compareSelection?.comparable ?? false,
    fromMeta:
      (compareSelection?.fromSave?.meta as SaveMeta | null | undefined) ?? null,
    toMeta:
      (compareSelection?.toSave?.meta as SaveMeta | null | undefined) ?? null,
    toHasMeta: compareSelection?.toHasMeta ?? false,
    capabilities: session?.dawCapabilities ?? [],
    format,
  });

  const activeDeepDiffRefs = useMemo(() => {
    if (!open || !session) return null;
    if (activeTab === "overview") return branchView?.deepDiffRefs ?? null;
    if (activeTab === "history") {
      return compareSelection?.comparable &&
        compareSelection.fromSave &&
        compareSelection.toSave
        ? {
            from: `save:${compareSelection.fromSave.id}`,
            to: `save:${compareSelection.toSave.id}`,
          }
        : null;
    }
    return null;
  }, [open, session, activeTab, branchView, compareSelection]);

  const drawerDeepDiff = useSessionDeepDiff(
    session?.id ?? null,
    activeDeepDiffRefs?.from ?? null,
    activeDeepDiffRefs?.to ?? null
  );

  const activeRepo = useMemo(
    () =>
      repos?.find((r) => r.id === session?.repoId) ??
      (session?.repoId != null ? repos?.[0] : undefined),
    [repos, session?.repoId]
  );

  const devices = useMemo(
    () =>
      extractDevices(branchView?.meta.structure ?? session?.structure ?? null),
    [branchView?.meta.structure, session?.structure]
  );

  const sessionsForPicker = sessionsList ?? [];
  const standaloneHref =
    activeSessionId != null
      ? (() => {
          const base = hrefFromParsedRoute(
            {
              kind: "session",
              sessionId: activeSessionId,
              trackId,
              collectionId,
            },
            projectId
          );
          const qs = new URLSearchParams({ standalone: "1" });
          if (
            requestedBranch ||
            (sessionBranches.length > 0 &&
              activeBranchName !== (session?.currentBranchName ?? "main"))
          ) {
            qs.set("branch", activeBranchName);
          }
          return `${base}?${qs.toString()}`;
        })()
      : null;

  return (
    <>
      <Sheet open={open} onOpenChange={(next) => !next && closeDrawer()}>
        <SheetContent
          side={isMobile ? "bottom" : "right"}
          className={cn(
            "flex flex-col p-0",
            isMobile
              ? "max-h-[88dvh]"
              : "w-full sm:max-w-[40rem] lg:max-w-[46rem]"
          )}
        >
          <TrackStudioScope open={open} />
          <SheetHeader className="border-b border-rule px-6 py-4 pr-12">
            <div className="flex items-center gap-2">
              {studio.openOn != null && (
                <span
                  aria-hidden
                  className="size-1.5 shrink-0 rounded-full bg-art ring-2 ring-art/25"
                />
              )}
              <span className={cn(LABEL, "text-ink-soft")}>STUDIO / DAW</span>
              <span className="text-micro text-ink-faint">· {trackTitle}</span>
            </div>

            <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0 flex-1">
                {sessionsForPicker.length >= 2 && activeSessionId != null ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <Select
                      value={String(activeSessionId)}
                      onValueChange={(val) =>
                        write({
                          session: val,
                          branch: null,
                          from: null,
                          to: null,
                        })
                      }
                      items={sessionsForPicker.map((s) => ({
                        value: String(s.id),
                        label: s.main ? `${s.name} (Main)` : s.name,
                      }))}
                    >
                      <SelectTrigger className="max-w-72 text-body font-medium">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {sessionsForPicker.map((s) => (
                          <SelectItem key={s.id} value={String(s.id)}>
                            {s.main ? `${s.name} (Main)` : s.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {canEdit && (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="sm">
                            <Plus data-icon="inline-start" />
                            Set
                            <ChevronDown data-icon="inline-end" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="start">
                          <DropdownMenuItem
                            onSelect={() => setLinkDialogOpen(true)}
                          >
                            <LinkIcon />
                            Link existing set…
                          </DropdownMenuItem>
                          <DropdownMenuItem asChild>
                            <AppLink
                              href={hrefFromParsedRoute(
                                {
                                  kind: "session-new",
                                  collectionId,
                                  trackId,
                                },
                                projectId
                              )}
                            >
                              <Plus />
                              New manual session
                            </AppLink>
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                  </div>
                ) : (
                  <SheetTitle className="truncate text-lead">
                    {session?.name ?? studio.mainSession?.name ?? "No DAW set"}
                  </SheetTitle>
                )}
                <SheetDescription className="sr-only">
                  Inspect linked DAW set details, save history, plugins, and
                  samples for {trackTitle}.
                </SheetDescription>
              </div>

              {activeSessionId != null && (
                <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                  {sessionBranches.length > 0 && (
                    <SessionBranchPicker
                      branches={sessionBranches}
                      value={activeBranchName}
                      now={nowIso}
                      shallow
                    />
                  )}
                  <OpenInDawButton
                    sessionId={activeSessionId}
                    holder={holder}
                    branch={activeBranchName}
                  />
                  {canEdit ? (
                    <Button
                      variant={session?.main ? "secondary" : "ghost"}
                      size="sm"
                      onClick={() => handleSetMain(!session?.main)}
                      aria-pressed={session?.main ?? false}
                    >
                      {session?.main ? (
                        <>
                          <StarFilled data-icon="inline-start" />
                          Main set
                        </>
                      ) : (
                        <>
                          <Star data-icon="inline-start" />
                          Make main
                        </>
                      )}
                    </Button>
                  ) : (
                    session?.main && (
                      <span className="inline-flex items-center gap-1 px-2 text-micro text-ink-soft">
                        <StarFilled className="size-3.5 text-ink" />
                        Main set
                      </span>
                    )
                  )}

                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <IconButton
                        variant="icon"
                        size="touch"
                        aria-label="Session actions"
                      >
                        <DotsHorizontal />
                      </IconButton>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      {standaloneHref && (
                        <DropdownMenuItem asChild>
                          <AppLink href={standaloneHref}>
                            <ExternalLink />
                            Open full session page ↗
                          </AppLink>
                        </DropdownMenuItem>
                      )}
                      {canEdit && (
                        <>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            onSelect={() => {
                              setEditName(session?.name ?? "");
                              setEditDialogOpen(true);
                            }}
                          >
                            <Pencil />
                            Edit set details
                          </DropdownMenuItem>
                          <DropdownMenuItem onSelect={handleUnlink}>
                            <LinkOff />
                            Unlink from this track
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            variant="destructive"
                            onSelect={() => {
                              if (confirmPolicy("session", feedback)) {
                                setDeleteDialogOpen(true);
                              } else {
                                void handleDelete();
                              }
                            }}
                          >
                            <Trash />
                            Delete session
                          </DropdownMenuItem>
                        </>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              )}
            </div>
          </SheetHeader>

          {activeSessionId == null ? (
            <div className="flex flex-1 flex-col items-start justify-center gap-3 px-6 py-10">
              <p className="text-body text-ink-soft">
                No DAW set is linked to {trackTitle} yet.
              </p>
              {canEdit && (
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    onClick={() => setLinkDialogOpen(true)}
                  >
                    <LinkIcon data-icon="inline-start" />
                    Link existing set…
                  </Button>
                  <Button variant="ghost" asChild>
                    <AppLink
                      href={hrefFromParsedRoute(
                        { kind: "session-new", collectionId, trackId },
                        projectId
                      )}
                    >
                      <Plus data-icon="inline-start" />
                      New manual session
                    </AppLink>
                  </Button>
                </div>
              )}
            </div>
          ) : (
            <Tabs
              value={activeTab}
              onValueChange={(next) =>
                write({ studio: next, from: null, to: null })
              }
              className="flex min-h-0 flex-1 flex-col"
            >
              <div className="border-b border-rule px-6">
                <TabsList variant="line">
                  <TabsTrigger value="overview">Overview</TabsTrigger>
                  <TabsTrigger value="history">History</TabsTrigger>
                  <TabsTrigger value="gear">Gear &amp; Samples</TabsTrigger>
                </TabsList>
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 py-5">
                {loadingSession ? (
                  <div className="flex items-center justify-center py-12">
                    <Spinner />
                  </div>
                ) : sessionLoadError || !session ? (
                  <div className="flex flex-col items-start gap-3 py-6">
                    <p className="text-small text-ink-soft">
                      Could not load session details.
                    </p>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={retryLoadSession}
                    >
                      Retry
                    </Button>
                  </div>
                ) : (
                  <>
                    <TabsContent value="overview" className="space-y-8">
                      <section className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3">
                        <div>
                          <p className={cn(LABEL, "text-ink-faint")}>DAW</p>
                          <MetadataItem>
                            {branchView?.meta.dawVersion ??
                              session.dawVersion ??
                              dawDisplayName}
                          </MetadataItem>
                        </div>
                        {dawCanReport(session, "tempo") && (
                          <div>
                            <p className={cn(LABEL, "text-ink-faint")}>BPM</p>
                            <MetadataItem>
                              {branchView?.meta.tempo != null
                                ? format.tempo(branchView.meta.tempo, {
                                    unit: true,
                                  })
                                : "—"}
                            </MetadataItem>
                          </div>
                        )}
                        {dawCanReport(session, "key") && (
                          <div>
                            <p className={cn(LABEL, "text-ink-faint")}>KEY</p>
                            <MetadataItem>
                              {format.key(
                                branchView?.meta.rootNote,
                                branchView?.meta.scale
                              ) ?? "—"}
                            </MetadataItem>
                          </div>
                        )}
                        {dawCanReport(session, "timeSignature") && (
                          <div>
                            <p className={cn(LABEL, "text-ink-faint")}>
                              TIME SIG
                            </p>
                            <MetadataItem>
                              {branchView?.meta.timeSignature ?? "—"}
                            </MetadataItem>
                          </div>
                        )}
                        {dawCanReport(session, "structure") && (
                          <div>
                            <p className={cn(LABEL, "text-ink-faint")}>
                              TRACKS
                            </p>
                            <MetadataItem>
                              {branchView?.meta.tracksCount ?? "—"}
                            </MetadataItem>
                          </div>
                        )}
                        {session.history.timeInSet > 0 && (
                          <div>
                            <p className={cn(LABEL, "text-ink-faint")}>
                              TIME IN SET
                            </p>
                            <MetadataItem>
                              {format.timeInSet(session.history.timeInSet)}
                            </MetadataItem>
                          </div>
                        )}
                      </section>

                      {branchView?.meta.structure ? (
                        <section>
                          <SectionHead
                            count={branchView.meta.structure.tracks.length}
                          >
                            STRUCTURE
                          </SectionHead>
                          <SaveDiffControls
                            key={`${activeBranchName}:${branchView.previous?.id ?? "first"}:${branchView.savedAt ?? "none"}`}
                            changes={changedTrackCount(
                              branchView.latestSave.structure
                            )}
                            defaultMode="whole"
                          >
                            <SaveDiffCard
                              diff={branchView.latestSave}
                              saves={branchView.latestSaves}
                              daw={
                                branchView.meta.dawVersion ??
                                session.dawVersion ??
                                dawDisplayName
                              }
                              format={format}
                              actions={
                                <>
                                  <SaveDiffModeSwitch />
                                  <SaveDiffStepper />
                                </>
                              }
                              {...drawerDeepDiff}
                            />
                          </SaveDiffControls>
                        </section>
                      ) : (
                        <p className="text-small text-ink-soft">
                          {structureEmptyLabel(session)}
                        </p>
                      )}

                      {activeRepo && (
                        <section className="space-y-2 border-t border-rule pt-5">
                          <SectionHead
                            action={
                              <AppLink
                                href={hrefFromParsedRoute(
                                  { kind: "repo", repoId: activeRepo.id },
                                  projectId
                                )}
                                className="text-micro text-ink-soft hover:text-ink"
                              >
                                Open repository →
                              </AppLink>
                            }
                          >
                            REPOSITORY
                          </SectionHead>
                          <div className="flex flex-wrap items-baseline justify-between gap-2 text-small">
                            <span className="text-ink">
                              {activeRepo.name} · {activeBranchName}
                            </span>
                            <span className="text-ink-soft tabular-nums">
                              {format.bytes(
                                activeRepo.storage.setBytes +
                                  activeRepo.storage.sampleBytes,
                                1
                              )}
                            </span>
                          </div>
                          <p className="text-micro text-ink-soft">
                            <LastPushLine
                              repo={activeRepo}
                              format={format}
                              viewerId={viewerId}
                            />
                          </p>
                          <div className="flex flex-wrap gap-2 pt-1">
                            {overviewSessionCommits[0] && (
                              <Button variant="outline" size="sm" asChild>
                                <ApiDownloadLink
                                  href={`/api/commits/${overviewSessionCommits[0].id}/set`}
                                  fallbackFilename={`${session.name}.als`}
                                >
                                  Download set
                                </ApiDownloadLink>
                              </Button>
                            )}
                            <Button variant="ghost" size="sm" asChild>
                              <ApiDownloadLink
                                href={`/api/repos/${activeRepo.id}/archive`}
                                fallbackFilename={`${activeRepo.name}.zip`}
                              >
                                Download repo
                              </ApiDownloadLink>
                            </Button>
                          </div>
                        </section>
                      )}

                      {(notePreview(session.notes) ||
                        session.attachments.length > 0) && (
                        <Collapsible
                          open={notesOpen}
                          onOpenChange={setNotesOpen}
                          className="border-t border-rule pt-4"
                        >
                          <CollapsibleTrigger className="flex w-full items-center gap-2 text-left text-small text-ink-soft hover:text-ink">
                            <CollapsibleChevron />
                            <span>
                              Session notes &amp; attachments (
                              {session.attachments.length})
                            </span>
                          </CollapsibleTrigger>
                          <CollapsibleContent className="space-y-3 pt-3 text-small">
                            {notePreview(session.notes) && (
                              <p className="whitespace-pre-wrap text-ink-soft">
                                {notePreview(session.notes)}
                              </p>
                            )}
                            {session.attachments.length > 0 && (
                              <Rows as="ul">
                                {session.attachments.map((att) => (
                                  <Row as="li" key={att.id}>
                                    <RowMain>
                                      <RowTitle>
                                        <a
                                          href={mediaDownloadUrl(att.assetPath)}
                                          download={att.name}
                                          className="hover:underline"
                                          title={att.name}
                                        >
                                          {att.name}
                                        </a>
                                      </RowTitle>
                                    </RowMain>
                                    <span className="text-micro text-ink-soft tabular-nums">
                                      {format.bytes(att.size, 1)}
                                    </span>
                                  </Row>
                                ))}
                              </Rows>
                            )}
                          </CollapsibleContent>
                        </Collapsible>
                      )}
                    </TabsContent>

                    <TabsContent value="history" className="space-y-6">
                      {loadingHistory ? (
                        <div className="flex items-center justify-center py-10">
                          <Spinner />
                        </div>
                      ) : !historyLog || session.saveCount === 0 ? (
                        <p className="text-small text-ink-soft">
                          No saves recorded yet.
                        </p>
                      ) : (
                        <>
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-micro text-ink-soft tabular-nums">
                              {pluralizeCount(
                                session.history.commits,
                                "commit"
                              )}{" "}
                              · {pluralizeCount(session.history.saves, "save")}
                              {session.history.timeInSet > 0
                                ? ` · ${format.timeInSet(session.history.timeInSet)}`
                                : ""}
                            </p>
                            {historyLog.hasCheckpoints && (
                              <ShowCheckpointsToggle
                                shown={showCheckpoints}
                                shallow
                              />
                            )}
                          </div>

                          <HistoryRuler
                            commits={historyLog.logCommits.map(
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
                            saves={historyLog.branchSaves.map(
                              ({ id, fileUpdatedAt, machineName }) => ({
                                id,
                                fileUpdatedAt,
                                machineName,
                              })
                            )}
                            marked={{
                              from: compareSelection?.fromId,
                              to: compareSelection?.toId,
                            }}
                            historyHref={currentHref}
                            now={nowIso}
                            shallow
                          />

                          {historyLog.showBranchGraph && (
                            <section>
                              <SectionHead
                                count={sessionBranches.length || undefined}
                              >
                                BRANCHES
                              </SectionHead>
                              <SessionBranchGraph
                                commits={sessionAllCommits}
                                branches={sessionBranches}
                                activeBranch={activeBranchName}
                                marked={{
                                  from: compareSelection?.fromId,
                                  to: compareSelection?.toId,
                                }}
                                historyHref={currentHref}
                                now={nowIso}
                                shallow
                              />
                            </section>
                          )}

                          {compareSelection?.toSave &&
                            (compareDiffState.diff ||
                              compareDiffState.loading) && (
                              <section>
                                <SectionHead>COMPARING</SectionHead>
                                {compareDiffState.diff ? (
                                  <SaveDiffControls
                                    key={`${compareSelection.fromSave?.id ?? "first"}:${compareSelection.toSave.id}`}
                                    changes={changedTrackCount(
                                      compareDiffState.diff.structure
                                    )}
                                    defaultMode="changes"
                                  >
                                    <SaveDiffCard
                                      diff={compareDiffState.diff}
                                      saves={{
                                        before:
                                          compareSelection.comparable &&
                                          compareSelection.fromSave
                                            ? stampOf(compareSelection.fromSave)
                                            : null,
                                        after: stampOf(compareSelection.toSave),
                                      }}
                                      daw={
                                        compareDiffState.dawVersion ??
                                        compareSelection.toSave.dawVersion ??
                                        compareSelection.toSave.meta
                                          ?.dawVersion ??
                                        dawDisplayName
                                      }
                                      format={format}
                                      when={
                                        <CompareControls
                                          options={historyLog.compareOptions}
                                          fromId={compareSelection.fromId}
                                          toId={compareSelection.toId}
                                          shallow
                                        />
                                      }
                                      actions={
                                        <>
                                          <SaveDiffModeSwitch />
                                          <SaveDiffStepper />
                                        </>
                                      }
                                      {...drawerDeepDiff}
                                    />
                                  </SaveDiffControls>
                                ) : (
                                  <div className="flex items-center justify-center py-8">
                                    <Spinner />
                                  </div>
                                )}
                              </section>
                            )}

                          <section>
                            <SectionHead>LOG</SectionHead>
                            {historySessionCommits.length === 0 ? (
                              <SessionSaveLog
                                saves={historyLog.uncommitted}
                                historyHref={currentHref}
                                retentionDays={
                                  session.history.contentRetentionDays
                                }
                                format={format}
                                marked={{
                                  from: compareSelection?.fromId,
                                  to: compareSelection?.toId,
                                }}
                              />
                            ) : (
                              <SessionCommitLog
                                entries={logEntries}
                                uncommitted={historyLog.uncommitted}
                                historyHref={currentHref}
                                canEdit={canEdit}
                                restoreOn={restoreHolder?.name ?? null}
                                retentionDays={
                                  session.history.contentRetentionDays
                                }
                                format={format}
                                marked={{
                                  from: compareSelection?.fromId,
                                  to: compareSelection?.toId,
                                }}
                              />
                            )}
                          </section>
                        </>
                      )}
                    </TabsContent>

                    <TabsContent value="gear" className="space-y-8">
                      <section className="space-y-3">
                        <SectionHead count={devices.thirdParty.length}>
                          PLUGINS &amp; DEVICES
                        </SectionHead>
                        {devices.thirdParty.length === 0 &&
                        devices.builtins.length === 0 ? (
                          <p className="text-small text-ink-soft">
                            No devices recorded in this set yet.
                          </p>
                        ) : (
                          <>
                            {devices.thirdParty.length > 0 && (
                              <Rows as="ul">
                                {devices.thirdParty.map((plugin) => (
                                  <Row as="li" key={plugin.name}>
                                    <RowMain>
                                      <RowTitle>
                                        <AppLink
                                          href={pluginsPageHref(
                                            projectId,
                                            {
                                              origin: "plugin",
                                              device: plugin.name,
                                            },
                                            shell.inventoryDefaults.plugins
                                          )}
                                          className="hover:underline"
                                        >
                                          {plugin.name}
                                        </AppLink>
                                      </RowTitle>
                                      {plugin.meta && (
                                        <RowMeta>{plugin.meta}</RowMeta>
                                      )}
                                    </RowMain>
                                    <span className="text-micro text-ink-soft tabular-nums">
                                      {plugin.count}{" "}
                                      {plugin.count === 1 ? "track" : "tracks"}
                                    </span>
                                  </Row>
                                ))}
                              </Rows>
                            )}
                            {devices.builtins.length > 0 && (
                              <Collapsible
                                open={builtinsOpen}
                                onOpenChange={setBuiltinsOpen}
                              >
                                <CollapsibleTrigger className="flex items-center gap-2 text-small text-ink-soft hover:text-ink">
                                  <CollapsibleChevron />
                                  <span>
                                    {devices.builtins.length} built-in{" "}
                                    {devices.builtins.length === 1
                                      ? "device"
                                      : "devices"}
                                  </span>
                                </CollapsibleTrigger>
                                <CollapsibleContent className="pt-2">
                                  <Rows as="ul">
                                    {devices.builtins.map((dev) => (
                                      <Row as="li" key={dev.name}>
                                        <RowMain>
                                          <RowTitle>
                                            <AppLink
                                              href={pluginsPageHref(
                                                projectId,
                                                {
                                                  origin: "builtin",
                                                  device: dev.name,
                                                },
                                                shell.inventoryDefaults.plugins
                                              )}
                                              className="hover:underline"
                                            >
                                              {dev.name}
                                            </AppLink>
                                          </RowTitle>
                                        </RowMain>
                                        <span className="text-micro text-ink-soft tabular-nums">
                                          {dev.count}{" "}
                                          {dev.count === 1 ? "track" : "tracks"}
                                        </span>
                                      </Row>
                                    ))}
                                  </Rows>
                                </CollapsibleContent>
                              </Collapsible>
                            )}
                          </>
                        )}
                      </section>

                      {(dawCanReport(session, "samplePaths") ||
                        session.repoId != null) &&
                        (session.samples?.length ?? 0) > 0 && (
                          <SessionSamples
                            session={session}
                            usage={projectSamples}
                            defaults={shell.inventoryDefaults.samples}
                          />
                        )}
                    </TabsContent>
                  </>
                )}
              </div>
            </Tabs>
          )}
        </SheetContent>
      </Sheet>

      <Dialog open={linkDialogOpen} onOpenChange={setLinkDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Link existing DAW set</DialogTitle>
          </DialogHeader>
          <SessionPicker
            trackId={trackId}
            onPicked={() => setLinkDialogOpen(false)}
          />
        </DialogContent>
      </Dialog>

      <Dialog open={editDialogOpen} onOpenChange={setEditDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Rename DAW set</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleRename} className="space-y-4">
            <Input
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              placeholder="Set name"
              autoFocus={!isMobile}
            />
            <DialogFooter>
              <Button
                type="button"
                variant="ghost"
                onClick={() => setEditDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={mutating || !editName.trim()}>
                <Check data-icon="inline-start" />
                Save
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <AlertDialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete session?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently removes &ldquo;{session?.name}&rdquo; and its
              recorded save history from Projammr.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={mutating}
              onClick={handleDelete}
            >
              Delete session
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
