"use client";

import { SetComments } from "@/components/comments/SetComments";
import { SET_COMMENT_PARAM } from "@/lib/set-comment";
import { setSessionMain } from "@/actions/sessions";
import { TRACK_STUDIO_SCOPE } from "@/components/commands/entity";
import { useCommandScope } from "@/components/commands/provider";
import { useOpenDeepLink } from "@/components/deep-link/DeepLinkProvider";
import { ApiDownloadLink } from "@/components/download/ApiDownloadLink";
import { ReadErrorState } from "@/components/feedback/ReadErrorState";
import { AppLink } from "@/components/navigation/AppLink";
import { SessionPicker } from "@/components/product-linking/pickers";
import { LastPushLine } from "@/components/repo/LastPush";
import { CompareControls } from "@/components/session/CompareControls";
import { ComparingSection } from "@/components/session/ComparingSection";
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
  buildSessionHistoryLog,
  resolveSessionCompareSelection,
} from "@/components/session/history-state";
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
import { useCloseStudio } from "@/components/track/use-close-studio";
import { onInvalidated } from "@/lib/mutation";
import {
  clientGetSession,
  clientGetSessionBranches,
  clientGetSessionCommits,
  clientGetSessionPresence,
  clientGetSessionSaves,
  clientGetTrackRepos,
  clientGetTrackSessions,
} from "@/lib/client-api";
import { dawCanReport, dawLabel, structureEmptyLabel } from "@/lib/daw";
import { SINCE_PREVIOUS_SAVE } from "@/components/session/SessionSaveDiffCard";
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
  FIRST_COMMITS,
  foldLog,
  type LogEntry,
  MOST_COMMITS,
  resolveBranchName,
  type SessionBranch,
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

type KeyedFetchState<K, T> =
  | { status: "idle" }
  | { status: "loading"; key: K }
  | { status: "ok"; key: K; data: T }
  | { status: "error"; key: K };

type SessionFetchState =
  | { status: "idle" }
  | { status: "loading"; sessionId: number }
  | {
      status: "ok";
      sessionId: number;
      detail: GetSession;
      presence: MachinePresence[];
    }
  | {
      status: "error";
      sessionId: number;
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

  const [sessionsFetch, setSessionsFetch] = useState<
    KeyedFetchState<number, Session[]>
  >({ status: "idle" });
  const [sessionsRetrySeq, setSessionsRetrySeq] = useState(0);
  const [reposFetch, setReposFetch] = useState<KeyedFetchState<number, Repo[]>>(
    { status: "idle" }
  );
  const [reposRetrySeq, setReposRetrySeq] = useState(0);
  const [sessionFetch, setSessionFetch] = useState<SessionFetchState>({
    status: "idle",
  });
  const [sessionRetrySeq, setSessionRetrySeq] = useState(0);
  const [branchesFetch, setBranchesFetch] = useState<
    KeyedFetchState<number, SessionBranch[]>
  >({ status: "idle" });
  const [loadedBranchesFor, setLoadedBranchesFor] = useState<number | null>(
    null
  );
  const [branchesRetrySeq, setBranchesRetrySeq] = useState(0);
  const [overviewFetch, setOverviewFetch] = useState<
    KeyedFetchState<string, { saves: SessionSave[]; commits: SessionCommit[] }>
  >({ status: "idle" });
  const [overviewRetrySeq, setOverviewRetrySeq] = useState(0);
  const [historyFetch, setHistoryFetch] = useState<
    KeyedFetchState<string, { saves: SessionSave[]; commits: SessionCommit[] }>
  >({ status: "idle" });
  const [historyRetrySeq, setHistoryRetrySeq] = useState(0);
  const [allBranchCommitsState, setAllBranchCommitsState] = useState<
    KeyedFetchState<number, SessionCommit[]>
  >({ status: "idle" });
  const loadedAllBranchCommitsForRef = useRef<number | null>(null);
  const [allBranchCommitsRetrySeq, setAllBranchCommitsRetrySeq] = useState(0);
  const loadedOverviewRef = useRef<{
    sessionId: number;
    branch: string;
  } | null>(null);
  const loadedHistoryRef = useRef<{
    sessionId: number;
    branch: string;
  } | null>(null);
  const [linkDialogOpen, setLinkDialogOpen] = useState(false);
  const [editDialogOpen, setEditDialogOpen] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [editName, setEditName] = useState("");
  const [notesOpen, setNotesOpen] = useState(false);
  const [builtinsOpen, setBuiltinsOpen] = useState(false);
  const [nowIso, setNowIso] = useState(() => new Date().toISOString());
  const [, startTransition] = useTransition();

  const { close: closeDrawer, dismiss: dismissDrawer } = useCloseStudio(open);

  const openStudio = useCallback(
    (tab: StudioTab = "overview") => {
      write({
        studio: tab,
        session: activeSessionId != null ? String(activeSessionId) : null,
      });
    },
    [write, activeSessionId]
  );

  const sessionsList =
    sessionsFetch.status === "ok" && sessionsFetch.key === trackId
      ? sessionsFetch.data
      : null;
  const sessionsLoadError =
    open && sessionsFetch.status === "error" && sessionsFetch.key === trackId;

  const repos =
    reposFetch.status === "ok" && reposFetch.key === trackId
      ? reposFetch.data
      : null;
  const reposLoadError =
    open && reposFetch.status === "error" && reposFetch.key === trackId;

  const activeFetch =
    open &&
    activeSessionId != null &&
    sessionFetch.status !== "idle" &&
    sessionFetch.sessionId === activeSessionId
      ? sessionFetch
      : null;
  const session = activeFetch?.status === "ok" ? activeFetch.detail : null;
  const sessionLoadError = activeFetch?.status === "error";
  const presence =
    activeFetch &&
    (activeFetch.status === "ok" || activeFetch.status === "error")
      ? activeFetch.presence
      : EMPTY_PRESENCE;
  const sessionBranches =
    open &&
    activeSessionId != null &&
    loadedBranchesFor === activeSessionId &&
    branchesFetch.status === "ok" &&
    branchesFetch.key === activeSessionId
      ? branchesFetch.data
      : EMPTY_BRANCHES;
  const branchesLoadError =
    open &&
    activeSessionId != null &&
    branchesFetch.status === "error" &&
    branchesFetch.key === activeSessionId;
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
    sessionFetch.status !== "idle" &&
    sessionFetch.sessionId === mainSessionId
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

  // Zero fetches while closed: load track sessions, repos, active session,
  // and branches independently when open so one failed read never blanks siblings.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void clientGetTrackSessions(trackId)
      .then((sessRes) => {
        if (cancelled) return;
        if (isActionError(sessRes)) {
          setSessionsFetch({ status: "error", key: trackId });
        } else {
          setSessionsFetch({ status: "ok", key: trackId, data: sessRes });
        }
      })
      .catch(() => {
        if (cancelled) return;
        setSessionsFetch({ status: "error", key: trackId });
      });
    return () => {
      cancelled = true;
    };
  }, [open, trackId, sessionsRetrySeq]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void clientGetTrackRepos(trackId)
      .then((reposRes) => {
        if (cancelled) return;
        if (isActionError(reposRes)) {
          setReposFetch({ status: "error", key: trackId });
        } else {
          setReposFetch({ status: "ok", key: trackId, data: reposRes });
        }
      })
      .catch(() => {
        if (cancelled) return;
        setReposFetch({ status: "error", key: trackId });
      });
    return () => {
      cancelled = true;
    };
  }, [open, trackId, reposRetrySeq]);

  useEffect(() => {
    if (!open || activeSessionId == null) return;
    let cancelled = false;
    void Promise.all([
      clientGetSession(activeSessionId),
      clientGetSessionPresence(activeSessionId).catch(() => EMPTY_PRESENCE),
    ])
      .then(([detailRes, presenceRes]) => {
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

  useEffect(() => {
    if (!open || activeSessionId == null) return;
    let cancelled = false;
    void clientGetSessionBranches(activeSessionId)
      .then((branchesRes) => {
        if (cancelled) return;
        if (isActionError(branchesRes)) {
          setBranchesFetch({ status: "error", key: activeSessionId });
          return;
        }
        setBranchesFetch({
          status: "ok",
          key: activeSessionId,
          data: branchesRes,
        });
        setLoadedBranchesFor(activeSessionId);
      })
      .catch(() => {
        if (cancelled) return;
        setBranchesFetch({ status: "error", key: activeSessionId });
      });
    return () => {
      cancelled = true;
    };
  }, [open, activeSessionId, branchesRetrySeq]);

  const retryLoadSessions = useCallback(() => {
    setSessionsFetch({ status: "loading", key: trackId });
    setSessionsRetrySeq((seq) => seq + 1);
  }, [trackId]);

  const retryLoadRepos = useCallback(() => {
    setReposFetch({ status: "loading", key: trackId });
    setReposRetrySeq((seq) => seq + 1);
  }, [trackId]);

  const retryLoadSession = useCallback(() => {
    if (activeSessionId != null) {
      setSessionFetch({ status: "loading", sessionId: activeSessionId });
    }
    setSessionRetrySeq((seq) => seq + 1);
  }, [activeSessionId]);

  const retryLoadBranches = useCallback(() => {
    if (activeSessionId != null) {
      setBranchesFetch({ status: "loading", key: activeSessionId });
    }
    setBranchesRetrySeq((seq) => seq + 1);
  }, [activeSessionId]);

  const retryLoadOverview = useCallback(() => {
    if (activeSessionId != null) {
      setOverviewFetch({
        status: "loading",
        key: `${activeSessionId}:${activeBranchName}`,
      });
    }
    setOverviewRetrySeq((seq) => seq + 1);
  }, [activeSessionId, activeBranchName]);

  const retryLoadHistory = useCallback(() => {
    if (activeSessionId != null) {
      setHistoryFetch({
        status: "loading",
        key: `${activeSessionId}:${activeBranchName}`,
      });
    }
    setHistoryRetrySeq((seq) => seq + 1);
  }, [activeSessionId, activeBranchName]);

  const retryLoadAllBranchCommits = useCallback(() => {
    if (activeSessionId != null) {
      setAllBranchCommitsState({ status: "loading", key: activeSessionId });
    }
    setAllBranchCommitsRetrySeq((seq) => seq + 1);
  }, [activeSessionId]);

  const needFullHistory = activeTab === "history";
  const overviewSavesLimit = requestedBranch?.trim() ? OVERVIEW_SAVES_LIMIT : 8;

  // Load history saves and branch commits in parallel with session detail / branches.
  // History loads up to 500 slim saves and commits without `meta` (carrying
  // server-computed summary chips) into separate state so switching back to
  // Overview keeps full metadata without re-fetching. `historyFetch` holds one
  // result, so `loadedHistoryRef` is cleared as each read starts and set only when
  // it succeeds: it never names a branch whose result has been replaced.
  useEffect(() => {
    if (!open || activeSessionId == null || !needFullHistory) return;
    const prevLoaded = loadedHistoryRef.current;
    if (
      prevLoaded?.sessionId === activeSessionId &&
      prevLoaded.branch === activeBranchName
    ) {
      return;
    }

    let cancelled = false;
    loadedHistoryRef.current = null;
    const key = `${activeSessionId}:${activeBranchName}`;
    void Promise.all([
      clientGetSessionSaves(activeSessionId, HISTORY_SAVES_LIMIT),
      clientGetSessionCommits(activeSessionId, {
        branch: activeBranchName,
        limit: MOST_COMMITS,
      }),
    ])
      .then(([savesRes, commitsRes]) => {
        if (cancelled) return;
        if (isActionError(savesRes) || isActionError(commitsRes)) {
          setHistoryFetch({ status: "error", key });
          return;
        }
        loadedHistoryRef.current = {
          sessionId: activeSessionId,
          branch: activeBranchName,
        };
        setHistoryFetch({
          status: "ok",
          key,
          data: { saves: savesRes, commits: commitsRes },
        });
      })
      .catch(() => {
        if (cancelled) return;
        setHistoryFetch({ status: "error", key });
      });
    return () => {
      cancelled = true;
    };
  }, [
    open,
    activeSessionId,
    activeBranchName,
    needFullHistory,
    historyRetrySeq,
  ]);

  // Overview loads 8 saves with full `meta` on the default branch (100 when a
  // specific branch is requested) for `resolveBranchSessionView`.
  // `loadedOverviewRef` follows `loadedHistoryRef`'s rule.
  useEffect(() => {
    if (!open || activeSessionId == null || needFullHistory) return;
    const prevLoaded = loadedOverviewRef.current;
    if (
      prevLoaded?.sessionId === activeSessionId &&
      prevLoaded.branch === activeBranchName
    ) {
      return;
    }

    let cancelled = false;
    loadedOverviewRef.current = null;
    const key = `${activeSessionId}:${activeBranchName}`;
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
    ])
      .then(([savesRes, commitsRes]) => {
        if (cancelled) return;
        if (isActionError(savesRes) || isActionError(commitsRes)) {
          setOverviewFetch({ status: "error", key });
          return;
        }
        loadedOverviewRef.current = {
          sessionId: activeSessionId,
          branch: activeBranchName,
        };
        setOverviewFetch({
          status: "ok",
          key,
          data: { saves: savesRes, commits: commitsRes },
        });
      })
      .catch(() => {
        if (cancelled) return;
        setOverviewFetch({ status: "error", key });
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
    overviewRetrySeq,
  ]);

  // Multi-branch sessions fetch all-branch commits once on History for the branch graph.
  const needAllBranches =
    open &&
    needFullHistory &&
    activeSessionId != null &&
    sessionBranches.length > 1;
  useEffect(() => {
    if (!needAllBranches || activeSessionId == null) return;
    if (loadedAllBranchCommitsForRef.current === activeSessionId) return;

    let cancelled = false;
    loadedAllBranchCommitsForRef.current = null;
    void clientGetSessionCommits(activeSessionId, { limit: MOST_COMMITS })
      .then((allCommitsRes) => {
        if (cancelled) return;
        if (isActionError(allCommitsRes)) {
          setAllBranchCommitsState({ status: "error", key: activeSessionId });
          return;
        }
        loadedAllBranchCommitsForRef.current = activeSessionId;
        setAllBranchCommitsState({
          status: "ok",
          key: activeSessionId,
          data: allCommitsRes,
        });
      })
      .catch(() => {
        if (cancelled) return;
        setAllBranchCommitsState({ status: "error", key: activeSessionId });
      });
    return () => {
      cancelled = true;
    };
  }, [needAllBranches, activeSessionId, allBranchCommitsRetrySeq]);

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
        try {
          const sessRes = await clientGetTrackSessions(trackId);
          if (cancelled || seq !== requestSeq) return;
          if (isActionError(sessRes)) {
            setSessionsFetch({ status: "error", key: trackId });
            return;
          }
          setSessionsFetch({ status: "ok", key: trackId, data: sessRes });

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
          if (cancelled || seq !== requestSeq) return;
          if (isActionError(detailRes)) {
            setSessionFetch((prev) => ({
              sessionId: activeSessionId,
              status: "error",
              presence:
                prev.status !== "idle" &&
                prev.status !== "loading" &&
                prev.sessionId === activeSessionId
                  ? prev.presence
                  : EMPTY_PRESENCE,
            }));
            return;
          }
          setSessionFetch((prev) => ({
            sessionId: activeSessionId,
            status: "ok",
            detail: detailRes,
            presence:
              prev.status !== "idle" &&
              prev.status !== "loading" &&
              prev.sessionId === activeSessionId
                ? prev.presence
                : EMPTY_PRESENCE,
          }));
        } catch {
          if (cancelled || seq !== requestSeq) return;
          setSessionsFetch({ status: "error", key: trackId });
        }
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
    open &&
    activeSessionId != null &&
    (activeFetch === null || activeFetch.status === "loading");
  const activeBranchKey =
    activeSessionId != null ? `${activeSessionId}:${activeBranchName}` : null;
  const overviewReady =
    activeBranchKey !== null &&
    overviewFetch.status === "ok" &&
    overviewFetch.key === activeBranchKey;
  const overviewLoadError =
    open &&
    activeBranchKey !== null &&
    overviewFetch.status === "error" &&
    overviewFetch.key === activeBranchKey;
  const historyReady =
    activeBranchKey !== null &&
    historyFetch.status === "ok" &&
    historyFetch.key === activeBranchKey;
  const historyLoadError =
    open &&
    activeBranchKey !== null &&
    historyFetch.status === "error" &&
    historyFetch.key === activeBranchKey;
  const overviewSessionSaves = overviewReady
    ? overviewFetch.data.saves
    : EMPTY_SAVES;
  const overviewSessionCommits = overviewReady
    ? overviewFetch.data.commits
    : EMPTY_COMMITS;
  const historySessionSaves = historyReady
    ? historyFetch.data.saves
    : EMPTY_SAVES;
  const historySessionCommits = historyReady
    ? historyFetch.data.commits
    : EMPTY_COMMITS;
  const allBranchCommitsReady =
    activeSessionId != null &&
    allBranchCommitsState.status === "ok" &&
    allBranchCommitsState.key === activeSessionId;
  const allBranchCommitsLoadError =
    needAllBranches &&
    activeSessionId != null &&
    allBranchCommitsState.status === "error" &&
    allBranchCommitsState.key === activeSessionId;
  const allBranchCommitsLoading =
    needAllBranches &&
    activeSessionId != null &&
    !allBranchCommitsReady &&
    !allBranchCommitsLoadError;
  const sessionAllCommits = historyReady
    ? sessionBranches.length > 1
      ? allBranchCommitsReady
        ? allBranchCommitsState.data
        : EMPTY_COMMITS
      : historySessionCommits
    : EMPTY_COMMITS;
  const loadingHistory =
    open &&
    activeTab === "history" &&
    activeSessionId != null &&
    !historyReady &&
    !historyLoadError;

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
    return buildSessionHistoryLog({
      saves: historySessionSaves,
      commits: historySessionCommits,
      allCommits: sessionAllCommits,
      activeBranch,
      branches: sessionBranches,
      capabilities: session.dawCapabilities,
      format,
    });
  }, [
    session,
    activeBranch,
    sessionBranches,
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
    return resolveSessionCompareSelection({
      known: historyLog.known,
      byId: historyLog.byId,
      toId: toIdParam,
      fromId,
    });
  }, [historyLog, toIdParam, fromId]);

  const compareDiffState = useSessionCompareDiff({
    sessionId: open && activeTab === "history" ? (session?.id ?? null) : null,
    fromRef: compareSelection?.fromRef,
    toRef: compareSelection?.toRef,
    comparable: compareSelection?.comparable ?? false,
    fromMeta: compareSelection?.beforeMeta ?? null,
    toMeta: compareSelection?.toMeta ?? null,
    toHasMeta: compareSelection?.toHasMeta ?? false,
    capabilities: session?.dawCapabilities ?? [],
    format,
  });

  const activeDeepDiffRefs = useMemo(() => {
    if (!open || !session) return null;
    if (activeTab === "overview") return branchView?.deepDiffRefs ?? null;
    if (activeTab === "history") return compareSelection?.deepDiffRefs ?? null;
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
      <Sheet open={open} onOpenChange={(next) => !next && dismissDrawer()}>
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
            <div className="flex min-w-0 items-center gap-2">
              {studio.openOn != null && (
                <span
                  aria-hidden
                  className="size-1.5 shrink-0 rounded-full bg-art ring-2 ring-art/25"
                />
              )}
              <span className={cn(LABEL, "shrink-0 text-ink-soft")}>
                STUDIO / DAW
              </span>
              <span aria-hidden className="text-micro text-ink-faint">
                ·
              </span>
              <button
                type="button"
                title={`Go to ${trackTitle}`}
                onClick={closeDrawer}
                className="min-w-0 truncate rounded-sm text-micro text-ink-soft outline-none hover:text-ink hover:underline focus-visible:focus-ring coarse:min-h-11"
              >
                {trackTitle}
              </button>
            </div>

            <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0 flex-1">
                {sessionsForPicker.length >= 2 && activeSessionId != null ? (
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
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
                      <SelectTrigger className="max-w-[min(100%,18rem)] text-body font-medium">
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
            {(sessionsLoadError ||
              (branchesLoadError && activeSessionId != null)) && (
              <div className="mt-2 space-y-2">
                {sessionsLoadError && (
                  <ReadErrorState
                    variant="compact"
                    title="Couldn't load linked DAW sets."
                    detail="Your linked sets are safe. Retry when your connection stabilizes."
                    onRetry={retryLoadSessions}
                  />
                )}
                {branchesLoadError && activeSessionId != null && (
                  <ReadErrorState
                    variant="compact"
                    title="Couldn't load branches."
                    detail="Your branches are safe. Retry when your connection stabilizes."
                    onRetry={retryLoadBranches}
                  />
                )}
              </div>
            )}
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
                  <ReadErrorState
                    title="Couldn't load session details."
                    detail="Your DAW set and saves are safe. Retry when your connection stabilizes."
                    onRetry={retryLoadSession}
                  />
                ) : (
                  <>
                    <TabsContent value="overview" className="space-y-8">
                      {overviewLoadError && (
                        <ReadErrorState
                          variant="compact"
                          title="Couldn't load recent saves and commits."
                          detail="Your saves and commits are safe. Retry when your connection stabilizes."
                          onRetry={retryLoadOverview}
                        />
                      )}
                      <section className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3">
                        {branchView?.savedAt && (
                          <div>
                            <p className={cn(LABEL, "text-ink-faint")}>
                              LAST SAVED
                            </p>
                            <MetadataItem>
                              <time
                                dateTime={branchView.savedAt}
                                title={format.dateTime(branchView.savedAt)}
                              >
                                {format.relative(branchView.savedAt)}
                              </time>
                            </MetadataItem>
                          </div>
                        )}
                        {branchView?.machineName && (
                          <div>
                            <p className={cn(LABEL, "text-ink-faint")}>
                              MACHINE
                            </p>
                            <MetadataItem>
                              {branchView.machineName}
                            </MetadataItem>
                          </div>
                        )}
                        <div>
                          <p className={cn(LABEL, "text-ink-faint")}>DAW</p>
                          <MetadataItem>
                            {dawLabel(
                              session,
                              branchView?.meta.dawVersion ?? session.dawVersion
                            )}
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
                        {branchView?.meta.scenesCount != null && (
                          <div>
                            <p className={cn(LABEL, "text-ink-faint")}>
                              SCENES
                            </p>
                            <MetadataItem>
                              {branchView.meta.scenesCount}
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
                              daw={dawLabel(
                                session,
                                branchView.meta.dawVersion ?? session.dawVersion
                              )}
                              changesHeading={SINCE_PREVIOUS_SAVE}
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
                      ) : !overviewLoadError ? (
                        <p className="text-small text-ink-soft">
                          {structureEmptyLabel(session)}
                        </p>
                      ) : null}

                      {reposLoadError ? (
                        <section className="space-y-2 border-t border-rule pt-5">
                          <SectionHead>REPOSITORY</SectionHead>
                          <ReadErrorState
                            variant="compact"
                            title="Couldn't load repository details."
                            detail="Your repository and commits are safe. Retry when your connection stabilizes."
                            onRetry={retryLoadRepos}
                          />
                        </section>
                      ) : activeRepo ? (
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
                      ) : null}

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

                      <SetComments
                        key={session.id}
                        sessionId={session.id}
                        commentId={
                          Number(searchParams.get(SET_COMMENT_PARAM)) || null
                        }
                      />
                    </TabsContent>

                    <TabsContent value="history" className="space-y-6">
                      {loadingHistory ? (
                        <div className="flex items-center justify-center py-10">
                          <Spinner />
                        </div>
                      ) : historyLoadError ? (
                        <ReadErrorState
                          variant="compact"
                          title="Couldn't load session history."
                          detail="Your saves and commits are safe. Retry when your connection stabilizes."
                          onRetry={retryLoadHistory}
                        />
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
                            commits={historyLog.rulerCommits}
                            saves={historyLog.rulerSaves}
                            marked={{
                              from: compareSelection?.fromId,
                              to: compareSelection?.toId,
                            }}
                            historyHref={currentHref}
                            now={nowIso}
                            shallow
                          />

                          {allBranchCommitsLoadError ? (
                            <section>
                              <SectionHead
                                count={sessionBranches.length || undefined}
                              >
                                BRANCHES
                              </SectionHead>
                              <ReadErrorState
                                variant="compact"
                                title="Couldn't load branch graph."
                                detail="Your branches and commits are safe. Retry when your connection stabilizes."
                                onRetry={retryLoadAllBranchCommits}
                              />
                            </section>
                          ) : allBranchCommitsLoading ? (
                            <section>
                              <SectionHead
                                count={sessionBranches.length || undefined}
                              >
                                BRANCHES
                              </SectionHead>
                              <div className="flex items-center justify-center py-4">
                                <Spinner />
                              </div>
                            </section>
                          ) : historyLog.showBranchGraph ? (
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
                          ) : null}

                          {compareSelection?.toSave &&
                            (compareDiffState.diff ||
                              compareDiffState.loading) && (
                              <ComparingSection
                                compareKey={`${compareSelection.fromSave?.id ?? "first"}:${compareSelection.toSave.id}`}
                              >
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
                                      daw={dawLabel(
                                        session,
                                        compareDiffState.dawVersion ??
                                          compareSelection.toSave.dawVersion ??
                                          compareSelection.toSave.meta
                                            ?.dawVersion
                                      )}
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
                              </ComparingSection>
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
