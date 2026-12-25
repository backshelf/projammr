import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock, spyOn } from "bun:test";
import * as clientApi from "@/lib/client-api";
import { ENTITY_COMMANDS } from "@/components/commands/entity";
import { EntitySurfaceProvider } from "@/components/commands/entity-surface";
import {
  CommandRegistry,
  ModalScopeBridge,
} from "@/components/commands/provider";
import type { ActionContext } from "@/components/commands/types";
import { CopyTextProvider } from "@/components/copy-text/CopyTextProvider";
import { fromCommitHref } from "@/components/track-audio/version-rows";
import { pluginsPageHref } from "@/lib/plugins-graph";
import { DEFAULT_POLICIES } from "@/lib/policies/policies";
import { PoliciesProvider } from "@/lib/policies/provider";
import type {
  ActionError,
  GetSession,
  GetTrack,
  MachinePresence,
  Repo,
  Session,
  SessionCommit,
  SessionSave,
  TrackSession,
  SessionSaveDiff,
} from "@workspace/api/api";
import type { SessionBranch } from "@workspace/ui/lib/commit-log";
import { TooltipProvider } from "@workspace/ui/components/tooltip";
import { stubGlobal, unstubAllGlobals } from "@workspace/test/globals";
import type { ReactNode } from "react";

let currentSearch = "";
const replaceCalls: string[] = [];
const routerPush = mock();
const routerRefresh = mock();

function createSearchParams() {
  return new URLSearchParams(currentSearch);
}

const { ProjectProvider } = await import("@/hooks/use-project-role");
const { AppThemeProvider } =
  await import("@/components/theme/AppThemeProvider");
mock.module("server-only", () => ({}));
mock.module("@/components/attachments/AssetActionsMenu", () => ({
  AssetActionsMenu: () => null,
}));
mock.module("@/components/uploads/use-upload-limit", () => ({
  useUploadLimit: () => null,
}));
mock.module("next/navigation", () => ({
  useRouter: () => ({
    replace: (href: string) => {
      replaceCalls.push(href);
      const qIdx = href.indexOf("?");
      currentSearch = qIdx >= 0 ? href.slice(qIdx + 1) : "";
    },
    push: routerPush,
    refresh: routerRefresh,
    back: () => window.history.back(),
  }),
  usePathname: () => "/project/5/track/10",
  useSearchParams: () => createSearchParams(),
}));

mock.module("@/components/navigation/AppLink", () => ({
  AppLink: ({
    href,
    children,
    ...props
  }: React.ComponentProps<"a"> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

const openDeepLinkMock = mock();
mock.module("@/components/deep-link/DeepLinkProvider", () => ({
  useOpenDeepLink: () => openDeepLinkMock,
  useNeedsDit: () => () => {},
}));

mock.module("@/components/session/OpenInDawButton", () => ({
  OpenInDawButton: ({
    holder,
    branch,
  }: {
    holder: { name: string } | null;
    branch?: string | null;
  }) => (
    <button
      type="button"
      data-holder={holder?.name ?? ""}
      data-branch={branch ?? ""}
    >
      Open in DAW
    </button>
  ),
}));

mock.module("@/components/product-linking/pickers", () => ({
  SessionPicker: ({
    trackId,
    onPicked,
  }: {
    trackId: number;
    onPicked?: () => void;
  }) => (
    <div data-testid="session-picker">
      SessionPicker:{trackId}
      <button type="button" onClick={() => onPicked?.()}>
        Pick session
      </button>
    </div>
  ),
  TrackPickerForSession: ({ set }: { set: { name: string } }) => (
    <div>Track for {set.name}</div>
  ),
}));

const setSessionMainMock = mock(async () => ({ ok: true }));
mock.module("@/actions/sessions", () => ({
  setSessionMain: setSessionMainMock,
}));

const sessionPatchMock = mock<
  (
    api: unknown,
    id: number,
    body: Record<string, unknown>
  ) => Promise<{ id: number }>
>(async () => ({ id: 812 }));
const sessionRemoveMock = mock<
  (api: unknown, id: number) => Promise<{ ok: boolean }>
>(async () => ({ ok: true }));
mock.module("@/entities/api", () => ({
  ENTITY_API: {
    session: {
      patch: sessionPatchMock,
      remove: sessionRemoveMock,
    },
  },
}));

mock.module("sonner", () => ({
  toast: Object.assign(mock(), { error: mock(), success: mock() }),
}));

const BASE_SESSION_ROW: Session = {
  id: 812,
  projectId: 5,
  trackId: 10,
  name: "Midnight_v4.als",
  daw: "ableton",
  dawName: "Ableton Live",
  dawVersion: "Live 12.1",
  dawCapabilities: [
    "tempo",
    "key",
    "timeSignature",
    "structure",
    "samplePaths",
  ],
  main: true,
  tempo: "128",
  timeSignature: "4/4",
  rootNote: "C#",
  scale: "Minor",
  tracksCount: 14,
  scenesCount: 4,
  localFilepath: "/sets/Midnight_v4.als",
  localFileMachineName: "Studio Mac",
  localFileCreatedAt: "2026-09-01T10:00:00Z",
  localFileUpdatedAt: "2026-09-14T10:00:00Z",
  inboxDismissedAt: null,
  fingerprint: null,
  repoId: 3,
  ditSetId: "set-1",
  currentBranchId: 1,
  priorityId: 1,
  createdAt: "2026-09-01T10:00:00Z",
  updatedAt: "2026-09-14T10:00:00Z",
} as unknown as Session;

const SESSION_DETAIL: GetSession = {
  ...BASE_SESSION_ROW,
  priority: { id: 1, name: "Normal", colour: "ink", rank: 1, isDefault: true },
  track: null,
  attachments: [],
  comments: [],
  labels: [],
  artwork: null,
  repoName: "midnight-repo",
  openOn: null,
  notes: null,
  notesText: null,
  structure: {
    tracks: [
      { kind: "audio", name: "1 Drums", devices: ["EQ Eight"] },
      { kind: "midi", name: "2 Lead", devices: ["Serum 2"] },
    ],
    plugins: {
      "Serum 2": { manufacturer: "Xfer Records", host: "vst3" },
    },
  },
  samples: [
    {
      path: "/Samples/kick.wav",
      kind: "project",
      status: "present",
      held: true,
      object: "obj-1",
      otherSessions: 2,
    },
  ],
  saveCount: 3,
  history: {
    commits: 1,
    saves: 3,
    timeInSet: 3600,
    contentRetentionDays: 30,
  },
  archived: false,
} as unknown as GetSession;

const SAVE_COLLIDING_ID_41: SessionSave = {
  id: 41,
  sessionId: 812,
  projectId: 5,
  fileUpdatedAt: "2026-09-10T10:00:00.000Z",
  machineName: "Laptop",
  source: "scan",
  branch: "main",
  hash: "hash-41",
  contentState: "held",
  meta: {
    tempo: "110",
    timeSignature: "4/4",
    rootNote: "A",
    scale: "Minor",
    tracksCount: 2,
    scenesCount: 1,
    dawVersion: "Live 12.0",
    samplePaths: [],
    structure: {
      tracks: [{ kind: "audio", name: "Old Drums", devices: [] }],
    },
  },
} as unknown as SessionSave;

const SAVE_80: SessionSave = {
  id: 80,
  sessionId: 812,
  projectId: 5,
  fileUpdatedAt: "2026-09-12T10:00:00.000Z",
  machineName: "Studio Mac",
  source: "scan",
  branch: "main",
  hash: "hash-80",
  contentState: "held",
  meta: {
    tempo: "120",
    timeSignature: "4/4",
    rootNote: "C#",
    scale: "Minor",
    tracksCount: 8,
    scenesCount: 2,
    dawVersion: "Live 12.1",
    samplePaths: [],
    structure: {
      tracks: [{ kind: "audio", name: "1 Drums", devices: ["EQ Eight"] }],
    },
  },
} as unknown as SessionSave;

const SAVE_90: SessionSave = {
  id: 90,
  sessionId: 812,
  projectId: 5,
  fileUpdatedAt: "2026-09-14T10:00:00.000Z",
  machineName: "Studio Mac",
  source: "commit",
  branch: "main",
  hash: "hash-90",
  contentState: "held",
  meta: {
    tempo: "128",
    timeSignature: "4/4",
    rootNote: "C#",
    scale: "Minor",
    tracksCount: 14,
    scenesCount: 4,
    dawVersion: "Live 12.1",
    samplePaths: ["/Samples/kick.wav"],
    structure: {
      tracks: [
        { kind: "audio", name: "1 Drums", devices: ["EQ Eight"] },
        { kind: "midi", name: "2 Strings", devices: ["Serum 2"] },
      ],
    },
  },
} as unknown as SessionSave;

let mockSaves: SessionSave[] = [SAVE_90, SAVE_80, SAVE_COLLIDING_ID_41];

const MOCK_COMMITS: SessionCommit[] = [
  {
    id: 41,
    hash: "deadbeef1234",
    parentHash: null,
    saveHash: "hash-90",
    branch: "main",
    kind: "user",
    message: "added strings",
    committedAt: "2026-09-14T10:05:00.000Z",
    authorName: "Alex",
    machineName: "Studio Mac",
    saves: [SAVE_90],
    samplesReferenced: 0,
    samplesHeld: 0,
    timeInSet: null,
  } as unknown as SessionCommit,
];

const MOCK_REPOS: Repo[] = [
  {
    id: 3,
    projectId: 5,
    name: "midnight-repo",
    storage: { setBytes: 2048, sampleBytes: 4096 },
    lastPush: null,
  } as unknown as Repo,
];

const getTrackSessionsMock = mock<() => Promise<Session[] | TrackSession[]>>(
  async () => [BASE_SESSION_ROW]
);
const getTrackReposMock = mock(async () => MOCK_REPOS);
const getSessionMock = mock<() => Promise<GetSession | ActionError>>(
  async () => SESSION_DETAIL
);
const getSessionBranchesMock = mock<() => Promise<SessionBranch[]>>(
  async () => []
);
const getSessionPresenceMock = mock<() => Promise<MachinePresence[]>>(
  async () => []
);
const getSessionSavesMock = mock(async () => mockSaves);
const getSessionCommitsMock = mock(async () => MOCK_COMMITS);
const getSessionDeepDiffMock = mock<
  (
    sessionId: number,
    from: string,
    to: string,
    options?: { signal?: AbortSignal }
  ) => Promise<clientApi.SessionDeepDiffResponse | ActionError>
>(async () => ({
  status: "ok",
  fromSaveId: 80,
  toSaveId: 90,
  diff: {
    tracks: [],
    sections: [],
    samplesReplaced: [],
    truncated: false,
  },
}));
const getSessionDiffMock = mock<
  (
    sessionId: number,
    options: { to: string; from?: string | null; signal?: AbortSignal }
  ) => Promise<SessionSaveDiff | ActionError>
>(async (_sessionId, { to, from }) => ({
  from: from ? Number(from.replace("save:", "")) : null,
  to: Number(to.replace("save:", "")),
  first: from == null,
  changed: true,
  dawVersion: "Live 12.1",
  chips: [{ label: "tempo 124 → 128", kind: "tempo" }],
  readouts: [
    {
      label: "Tempo",
      gauge: "transition",
      from: "124 BPM",
      to: "128 BPM",
    },
  ],
  structure: null,
  samples: { added: [], removed: [] },
  colors: false,
}));

const getMyMachinesMock = mock<
  () => Promise<
    | {
        machines: Array<{
          id: string;
          name: string;
          online: boolean;
          repoIds: number[];
        }>;
      }
    | ActionError
  >
>(async () => ({ machines: [] }));

mock.module("@/lib/client-api", () => ({
  ...clientApi,
  clientGetMyMachines: getMyMachinesMock,
  clientGetTrackSessions: getTrackSessionsMock,
  clientGetTrackRepos: getTrackReposMock,
  clientGetSession: getSessionMock,
  clientGetSessionBranches: getSessionBranchesMock,
  clientGetSessionPresence: getSessionPresenceMock,
  clientGetSessionSaves: getSessionSavesMock,
  clientGetSessionCommits: getSessionCommitsMock,
  clientGetSessionDiff: getSessionDiffMock,
  getSessionDeepDiff: getSessionDeepDiffMock,
}));

const commentsMock = mock(async () => [
  {
    id: 77,
    parentId: null,
    content: "printing them tonight",
    targetType: "session",
    targetId: 812,
    positionMs: null,
    createdAt: "2026-09-14T10:00:00.000Z",
    resolvedAt: null,
    replies: [],
    user: { id: "u2", name: "Ada" },
    viewerCan: { amend: false, resolve: false },
  },
]);
mock.module("@/actions/comments", () => ({
  createComment: mock(),
  deleteComment: mock(),
  getCommentsForTarget: commentsMock,
  reopenComment: mock(),
  resolveComment: mock(),
  updateComment: mock(),
}));

const realCommitLog = await import("@workspace/ui/lib/commit-log");
const buildCommitsSpy = mock(realCommitLog.buildCommits);
mock.module("@workspace/ui/lib/commit-log", () => ({
  ...realCommitLog,
  buildCommits: buildCommitsSpy,
}));

const realSessionDiff = await import("@workspace/session-diff");
const diffSavesSpy = mock(realSessionDiff.diffSaves);
mock.module("@workspace/session-diff", () => ({
  ...realSessionDiff,
  diffSaves: diffSavesSpy,
}));

const { TrackStudioDrawer } = await import("./TrackStudioDrawer");
const { TrackStudioRailBlock } = await import("./TrackStudioRailBlock");
const { useTrackStudioActions } = await import("./track-studio-bridge");

mock.module("next/dynamic", () => ({
  default: () => TrackStudioDrawer,
}));

const { TrackStudioDrawerHost } = await import("./TrackStudioDrawerHost");

const COMMAND_CONTEXT = {
  router: { push: routerPush, refresh: routerRefresh },
} as unknown as ActionContext;

const STUDIO_PROP: GetTrack["studio"] = {
  sessionCount: 1,
  commitCount: 1,
  saveCount: 3,
  lastSaveAt: "2026-09-14T10:00:00.000Z",
  openOn: null,
  openSessionId: null,
  mainSession: {
    id: 812,
    name: "Midnight_v4.als",
    daw: "ableton",
    dawName: "Ableton Live",
    dawVersion: "Live 12.1",
    repoId: 3,
    main: true,
  },
};

function Wrapper({ children }: { children: ReactNode }) {
  return (
    <PoliciesProvider policies={DEFAULT_POLICIES}>
      <AppThemeProvider bindThemeHotkey={false}>
        <ProjectProvider project={{ id: 5, name: "P", role: "editor" }}>
          <CopyTextProvider>
            <TooltipProvider>
              <CommandRegistry
                commands={ENTITY_COMMANDS}
                context={COMMAND_CONTEXT}
              >
                <ModalScopeBridge>
                  <EntitySurfaceProvider previousHref={null} nextHref={null}>
                    {children}
                  </EntitySurfaceProvider>
                </ModalScopeBridge>
              </CommandRegistry>
            </TooltipProvider>
          </CopyTextProvider>
        </ProjectProvider>
      </AppThemeProvider>
    </PoliciesProvider>
  );
}

function renderDrawer(
  over: {
    search?: string;
    canEdit?: boolean;
    studio?: GetTrack["studio"];
  } = {}
) {
  currentSearch = over.search ?? "";
  return render(
    <TrackStudioDrawer
      projectId={5}
      trackId={10}
      trackTitle="Nightfall"
      studio={over.studio ?? STUDIO_PROP}
      canEdit={over.canEdit ?? true}
      viewerId="u1"
    />,
    { wrapper: Wrapper }
  );
}

afterEach(() => {
  cleanup();
  unstubAllGlobals();
  currentSearch = "";
  replaceCalls.length = 0;
  mockSaves = [SAVE_90, SAVE_80, SAVE_COLLIDING_ID_41];
  getTrackSessionsMock.mockClear();
  getTrackReposMock.mockClear();
  getSessionMock.mockClear();
  getSessionBranchesMock.mockClear();
  getSessionPresenceMock.mockClear();
  getSessionSavesMock.mockClear();
  getSessionCommitsMock.mockClear();
  getSessionDiffMock.mockClear();
  getSessionDeepDiffMock.mockClear();
  buildCommitsSpy.mockClear();
  diffSavesSpy.mockClear();
  setSessionMainMock.mockClear();
  sessionPatchMock.mockClear();
  sessionRemoveMock.mockClear();
  routerPush.mockClear();
  routerRefresh.mockClear();
  openDeepLinkMock.mockClear();
  getMyMachinesMock.mockClear();
  getMyMachinesMock.mockImplementation(async () => ({ machines: [] }));
});

describe("TrackStudioDrawer", () => {
  it("performs zero client fetches while closed", () => {
    renderDrawer({ search: "" });

    expect(screen.queryByText("STUDIO / DAW")).toBeNull();
    expect(getTrackSessionsMock).not.toHaveBeenCalled();
    expect(getTrackReposMock).not.toHaveBeenCalled();
    expect(getSessionMock).not.toHaveBeenCalled();
    expect(getSessionPresenceMock).not.toHaveBeenCalled();
    expect(getSessionSavesMock).not.toHaveBeenCalled();
    expect(getSessionCommitsMock).not.toHaveBeenCalled();
  });

  it("toggles Track Studio with the w command outside editable inputs without triggering router.replace", async () => {
    const historyUrls: string[] = [];
    const origReplaceState = window.history.replaceState.bind(window.history);
    let rerenderHost: (() => void) | null = null;
    window.history.replaceState = ((
      data: unknown,
      unused: string,
      url?: string | URL | null
    ) => {
      if (typeof url === "string") {
        historyUrls.push(url);
        const qIdx = url.indexOf("?");
        currentSearch = qIdx >= 0 ? url.slice(qIdx + 1) : "";
      }
      origReplaceState(data, unused, url);
      rerenderHost?.();
    }) as typeof window.history.replaceState;

    try {
      const view = render(
        <div>
          <input aria-label="Track note" />
          <TrackStudioDrawerHost
            projectId={5}
            trackId={10}
            trackTitle="Nightfall"
            studio={STUDIO_PROP}
            canEdit={true}
            viewerId="u1"
          />
        </div>,
        { wrapper: Wrapper }
      );
      rerenderHost = () =>
        view.rerender(
          <div>
            <input aria-label="Track note" />
            <TrackStudioDrawerHost
              projectId={5}
              trackId={10}
              trackTitle="Nightfall"
              studio={STUDIO_PROP}
              canEdit={true}
              viewerId="u1"
            />
          </div>
        );

      const input = view.container.querySelector("input")!;
      input.focus();
      fireEvent.keyDown(input, { key: "w" });
      expect(historyUrls).toEqual([]);
      expect(replaceCalls).toEqual([]);

      input.blur();
      await act(async () => {
        fireEvent.keyDown(window, { key: "w" });
      });
      expect(historyUrls).toEqual([
        "/project/5/track/10?studio=overview&session=812",
      ]);
      expect(replaceCalls).toEqual([]);

      await waitFor(() => {
        expect(screen.getByText("128 BPM")).toBeTruthy();
      });

      // Pressing `w` again while the drawer is open toggles it closed via TRACK_STUDIO_SCOPE.
      await act(async () => {
        fireEvent.keyDown(window, { key: "w" });
      });
      expect(historyUrls.at(-1)).toBe("/project/5/track/10");
      expect(replaceCalls).toEqual([]);
    } finally {
      window.history.replaceState = origReplaceState;
    }
  });

  it("renders overview metadata, repository, and its own page", async () => {
    renderDrawer({ search: "studio=overview&session=812" });

    await waitFor(() => {
      expect(screen.getByText("128 BPM")).toBeTruthy();
    });
    expect(screen.getByText("C# Minor")).toBeTruthy();
    expect(screen.getByText("4/4")).toBeTruthy();
    expect(screen.getByText("14")).toBeTruthy();
    expect(screen.getByText("REPOSITORY")).toBeTruthy();
    // When and where it was last saved lead, then what the set holds.
    const labels = [...document.querySelectorAll("section.grid p")]
      .map((label) => label.textContent)
      .filter((text) => text === text?.toUpperCase());
    expect(labels.slice(0, 2)).toEqual(["LAST SAVED", "MACHINE"]);
    expect(labels).toContain("SCENES");
    expect(screen.getByText("Ableton Live 12.1")).toBeTruthy();

    expect(
      screen.getByRole("link", { name: "Open full page" }).getAttribute("href")
    ).toBe("/project/5/track/10/session/812");
  });

  it("shows the set's comments and takes the reader to the one asked for", async () => {
    const scrolled = spyOn(Element.prototype, "scrollIntoView");
    try {
      renderDrawer({ search: "studio=overview&session=812&setComment=77" });

      const comment = await screen.findByText("printing them tonight");
      expect(commentsMock).toHaveBeenCalledWith("session", 812);
      await waitFor(() => expect(scrolled).toHaveBeenCalledTimes(1));
      expect((scrolled.mock.contexts[0] as Element).contains(comment)).toBe(
        true
      );
    } finally {
      scrolled.mockRestore();
    }
  });

  it("does not duplicate saves/commits fetches when switching overview -> history or opening history directly", async () => {
    const { rerender } = renderDrawer({
      search: "studio=overview&session=812",
    });

    await waitFor(() => {
      expect(getSessionMock).toHaveBeenCalledTimes(1);
    });
    expect(getSessionSavesMock).toHaveBeenCalledTimes(1);
    expect(getSessionSavesMock).toHaveBeenCalledWith(812, 8, {
      includeMeta: true,
    });
    expect(getSessionCommitsMock).toHaveBeenCalledTimes(1);

    currentSearch = "studio=history&session=812";
    await act(async () => {
      rerender(
        <TrackStudioDrawer
          projectId={5}
          trackId={10}
          trackTitle="Nightfall"
          studio={STUDIO_PROP}
          canEdit={true}
          viewerId="u1"
        />
      );
    });

    await waitFor(() => {
      expect(getSessionSavesMock).toHaveBeenCalledTimes(2);
    });
    expect(getSessionSavesMock).toHaveBeenLastCalledWith(812, 500);
    expect(getSessionCommitsMock).toHaveBeenCalledTimes(2);
    // Session detail & presence must not re-fetch on tab switch.
    expect(getSessionMock).toHaveBeenCalledTimes(1);
    expect(getSessionPresenceMock).toHaveBeenCalledTimes(1);
  });

  it("resolves fromCommitHref to=<saveId> to the commit's save even when commit.id collides with another save", async () => {
    const href = fromCommitHref(
      {
        saveId: 90,
        sessionId: 812,
        sessionName: "Coast Road.als",
        savedAt: "2026-09-14T10:00:00.000Z",
        newer: null,
        commit: {
          id: 41,
          message: "added strings",
          committedAt: "2026-09-14T10:05:00.000Z",
          branch: "main",
          kind: "user",
        },
      },
      { projectId: 5, trackId: 10 }
    );
    expect(href).toBe(
      "/project/5/track/10?studio=history&session=812&branch=main&to=90"
    );
    const search = href!.split("?")[1]!;

    renderDrawer({ search });

    await waitFor(() => {
      expect(screen.getByText("COMPARING")).toBeTruthy();
    });
    // Must compare save 90 (2 Strings, 14 tracks), NOT save 41 (Old Drums).
    expect(screen.getAllByText(/2 Strings/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Old Drums/)).toBeNull();
    // Opening directly on history must issue only one saves/commits fetch.
    expect(getSessionSavesMock).toHaveBeenCalledTimes(1);
    expect(getSessionCommitsMock).toHaveBeenCalledTimes(1);
  });

  it("starts saves and commits fetches in parallel with session and branches instead of waiting for Effect 1", async () => {
    let resolveSession!: (v: GetSession) => void;
    let resolveBranches!: (v: SessionBranch[]) => void;
    getSessionMock.mockImplementationOnce(
      () => new Promise<GetSession>((r) => (resolveSession = r))
    );
    getSessionBranchesMock.mockImplementationOnce(
      () => new Promise<SessionBranch[]>((r) => (resolveBranches = r))
    );

    try {
      renderDrawer({ search: "studio=overview&session=812" });

      await waitFor(() => {
        expect(getSessionMock).toHaveBeenCalledTimes(1);
      });
      // Saves and commits must already be in flight before session/branches settle.
      expect(getSessionSavesMock).toHaveBeenCalledTimes(1);
      expect(getSessionCommitsMock).toHaveBeenCalledTimes(1);

      await act(async () => {
        resolveSession(SESSION_DETAIL);
        resolveBranches([
          {
            id: 1,
            name: "main",
            headCommitHash: "deadbeef1234",
            isCurrent: true,
            lastCommitAt: "2026-09-14T10:05:00.000Z",
            lastSaveAt: "2026-09-14T10:00:00.000Z",
            commitCount: 1,
            saveCount: 3,
          },
        ]);
      });

      await waitFor(() => {
        expect(screen.getByText("128 BPM")).toBeTruthy();
      });
      // Resolving session/branches on the same branch must not duplicate saves/commits.
      expect(getSessionSavesMock).toHaveBeenCalledTimes(1);
      expect(getSessionCommitsMock).toHaveBeenCalledTimes(1);
    } finally {
      getSessionMock.mockImplementation(async () => SESSION_DETAIL);
      getSessionBranchesMock.mockImplementation(async () => []);
    }
  });

  it("renders embedded per-sample reuse counts on Gear & Samples tab without fetching project samples", async () => {
    renderDrawer({ search: "studio=gear&session=812" });

    await waitFor(() => {
      expect(screen.getByText("Serum 2")).toBeTruthy();
    });
    expect(screen.getByText("1 built-in device")).toBeTruthy();
    expect(screen.getByText("kick.wav")).toBeTruthy();
    expect(screen.getByText(/in 2 other sets/)).toBeTruthy();
    expect("clientGetProjectSamples" in clientApi).toBe(false);
  });

  it("gates editing actions for viewers while keeping the way to its page", async () => {
    renderDrawer({ search: "studio=overview&session=812", canEdit: false });

    await waitFor(() => {
      expect(screen.getByText("Main set")).toBeTruthy();
    });
    expect(
      screen.queryByRole("button", { name: /Make main|Main set/ })
    ).toBeNull();

    expect(
      screen.getByRole("link", { name: "Open full page" }).getAttribute("href")
    ).toBe("/project/5/track/10/session/812");
    expect(screen.queryByRole("button", { name: "Set actions" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Set" })).toBeNull();
  });

  it("does not render previous session's saves or commits while new session's saves load", async () => {
    const session813: GetSession = {
      ...SESSION_DETAIL,
      id: 813,
      name: "Sunrise_v1.als",
      main: false,
      tempo: "100",
      rootNote: "F",
      scale: "Major",
      tracksCount: 2,
      structure: {
        tracks: [{ kind: "audio", name: "Sunrise Pad", devices: [] }],
      },
      samples: [],
      saveCount: 1,
      history: {
        commits: 1,
        saves: 1,
        timeInSet: 600,
        contentRetentionDays: 30,
      },
    } as unknown as GetSession;

    const save813: SessionSave = {
      id: 913,
      sessionId: 813,
      projectId: 5,
      fileUpdatedAt: "2026-09-15T10:00:00.000Z",
      machineName: "Studio Mac",
      source: "scan",
      branch: "main",
      hash: "hash-913",
      contentState: "held",
      meta: {
        tempo: "100",
        timeSignature: "4/4",
        rootNote: "F",
        scale: "Major",
        tracksCount: 1,
        scenesCount: 1,
        dawVersion: "Live 12.1",
        samplePaths: [],
        structure: {
          tracks: [{ kind: "audio", name: "Sunrise Pad", devices: [] }],
        },
      },
    } as unknown as SessionSave;

    const commit813: SessionCommit = {
      ...MOCK_COMMITS[0]!,
      id: 99,
      saveHash: "hash-913",
      message: "sunrise init",
      saves: [save813],
    } as unknown as SessionCommit;

    let resolveSaves813!: (rows: SessionSave[]) => void;
    let resolveCommits813!: (rows: SessionCommit[]) => void;

    getTrackSessionsMock.mockImplementationOnce(async () => [
      BASE_SESSION_ROW,
      { ...BASE_SESSION_ROW, id: 813, name: "Sunrise_v1.als", main: false },
    ]);
    getSessionMock.mockImplementation(async (id?: number) =>
      id === 813 ? session813 : SESSION_DETAIL
    );
    getSessionSavesMock.mockImplementation(async (id?: number) => {
      if (id === 813) {
        return new Promise<SessionSave[]>((resolve) => {
          resolveSaves813 = resolve;
        });
      }
      return mockSaves;
    });
    getSessionCommitsMock.mockImplementation(async (id?: number) => {
      if (id === 813) {
        return new Promise<SessionCommit[]>((resolve) => {
          resolveCommits813 = resolve;
        });
      }
      return MOCK_COMMITS;
    });

    try {
      const { rerender } = renderDrawer({
        search: "studio=overview&session=812",
      });

      await waitFor(() => {
        expect(screen.getByText("128 BPM")).toBeTruthy();
        expect(
          screen
            .getByRole("link", { name: "Download set" })
            .getAttribute("href")
        ).toBe("/api/commits/41/set");
      });

      // Switch to session 813 while its saves/commits are still pending.
      currentSearch = "studio=overview&session=813";
      await act(async () => {
        rerender(
          <TrackStudioDrawer
            projectId={5}
            trackId={10}
            trackTitle="Nightfall"
            studio={STUDIO_PROP}
            canEdit={true}
            viewerId="u1"
          />
        );
      });

      await waitFor(() => {
        expect(screen.getByText("100 BPM")).toBeTruthy();
      });

      // Must NOT leak session 812's commit 41 or session 812's save timestamp/diff!
      expect(screen.queryByRole("link", { name: "Download set" })).toBeNull();
      // Session 812's SAVE_90 had "2 Strings" in previous save; must not appear as
      // "removed" diff against 813's structure.
      expect(screen.queryByText(/2 Strings/)).toBeNull();

      await act(async () => {
        resolveSaves813([save813]);
        resolveCommits813([commit813]);
      });

      await waitFor(() => {
        expect(
          screen
            .getByRole("link", { name: "Download set" })
            .getAttribute("href")
        ).toBe("/api/commits/99/set");
      });
    } finally {
      getTrackSessionsMock.mockImplementation(async () => [BASE_SESSION_ROW]);
      getSessionMock.mockImplementation(async () => SESSION_DETAIL);
      getSessionSavesMock.mockImplementation(async () => mockSaves);
      getSessionCommitsMock.mockImplementation(async () => MOCK_COMMITS);
    }
  });

  it("renders BranchPicker and BranchGraph across branches and enables Restore when any online machine exists", async () => {
    const branches = [
      {
        id: 1,
        name: "main",
        headCommitHash: "deadbeef1234",
        isCurrent: true,
        lastCommitAt: "2026-09-14T10:05:00.000Z",
        lastSaveAt: "2026-09-14T10:00:00.000Z",
        commitCount: 1,
        saveCount: 3,
      },
      {
        id: 2,
        name: "alt",
        headCommitHash: "cafebabe5678",
        isCurrent: false,
        lastCommitAt: "2026-09-15T10:05:00.000Z",
        lastSaveAt: "2026-09-15T10:00:00.000Z",
        commitCount: 1,
        saveCount: 1,
      },
    ];
    const altSave: SessionSave = {
      ...SAVE_90,
      id: 95,
      branchId: 2,
      branch: "alt",
      hash: "hash-95",
      fileUpdatedAt: "2026-09-15T10:00:00.000Z",
      meta: {
        ...SAVE_90.meta!,
        tempo: "98",
        tracksCount: 6,
      },
    } as unknown as SessionSave;
    const altCommit: SessionCommit = {
      ...MOCK_COMMITS[0]!,
      id: 42,
      hash: "cafebabe5678",
      parentHash: "deadbeef1234",
      saveHash: "hash-95",
      branch: "alt",
      message: "alt bassline",
      committedAt: "2026-09-15T10:05:00.000Z",
      saves: [altSave],
    } as unknown as SessionCommit;

    getSessionBranchesMock.mockImplementation(async () => branches);
    getSessionPresenceMock.mockImplementation(async () => [
      {
        id: "m-remote",
        name: "Laptop",
        tracksRepo: false,
        openingThis: false,
      },
    ]);
    getSessionSavesMock.mockImplementation(async () => [altSave, ...mockSaves]);
    getSessionCommitsMock.mockImplementation(
      async (_id?: number, opts?: { branch?: string }) => {
        if (opts?.branch === "alt") return [altCommit];
        if (opts?.branch === "main") return MOCK_COMMITS;
        return [altCommit, ...MOCK_COMMITS];
      }
    );

    try {
      renderDrawer({ search: "studio=history&session=812&branch=alt" });

      await waitFor(() => {
        expect(
          screen.getByRole("button", { name: "Branch: alt" })
        ).toBeTruthy();
      });
      await waitFor(() => {
        expect(
          screen.getByRole("group", { name: "Branch commit graph" })
        ).toBeTruthy();
      });

      // Open in DAW still requires a tracking machine, while Restore is enabled on the online non-tracking machine.
      const openBtn = screen.getByRole("button", { name: "Open in DAW" });
      expect(openBtn.getAttribute("data-holder")).toBe("");
      expect(openBtn.getAttribute("data-branch")).toBe("alt");

      fireEvent.click(
        screen.getAllByRole("button", { name: /More actions for commit/ })[0]!
      );
      const restore = await screen.findByRole("menuitem", {
        name: /Restore on this computer/,
      });
      expect(restore.textContent).toContain("Restores on ");
    } finally {
      getSessionBranchesMock.mockImplementation(async () => []);
      getSessionPresenceMock.mockImplementation(async () => []);
      getSessionSavesMock.mockImplementation(async () => mockSaves);
      getSessionCommitsMock.mockImplementation(async () => MOCK_COMMITS);
    }
  });

  it("lazy-fetches deep diff only on track expand in History compare and aborts stale requests on commit switch", async () => {
    let resolveFirst!: (res: clientApi.SessionDeepDiffResponse) => void;
    let firstSignal: AbortSignal | undefined;

    getSessionDeepDiffMock.mockImplementation(
      async (_sessionId, from, to, opts) => {
        if (from === "save:80" && to === "save:90") {
          firstSignal = opts?.signal;
          return new Promise<clientApi.SessionDeepDiffResponse>((resolve) => {
            resolveFirst = resolve;
          });
        }
        return {
          status: "ok",
          fromSaveId: 41,
          toSaveId: 80,
          diff: {
            tracks: [
              {
                id: null,
                name: "1 Drums",
                kind: "audio",
                status: "changed",
                mixer: {
                  volumeDb: { from: -9, to: -4 },
                  sends: [],
                },
                devices: [],
                clips: [],
                automation: [],
              },
            ],
            sections: [],
            samplesReplaced: [],
            truncated: false,
          },
        };
      }
    );

    try {
      const { rerender } = renderDrawer({
        search: "studio=history&session=812&to=90",
      });

      await waitFor(() => {
        expect(screen.getByText("COMPARING")).toBeTruthy();
      });
      // Zero eager deep-diff requests before a track is expanded.
      expect(getSessionDeepDiffMock).not.toHaveBeenCalled();

      fireEvent.click(
        screen.getByRole("button", {
          name: /Show 2 Strings deep diff details/i,
        })
      );
      expect(getSessionDeepDiffMock).toHaveBeenCalledTimes(1);
      expect(getSessionDeepDiffMock.mock.calls[0]?.slice(0, 3)).toEqual([
        812,
        "save:80",
        "save:90",
      ]);
      expect(firstSignal?.aborted).toBe(false);

      // Switch compared save before the first deep-diff resolves.
      currentSearch = "studio=history&session=812&to=80";
      await act(async () => {
        rerender(
          <TrackStudioDrawer
            projectId={5}
            trackId={10}
            trackTitle="Nightfall"
            studio={STUDIO_PROP}
            canEdit={true}
            viewerId="u1"
          />
        );
      });

      expect(firstSignal?.aborted).toBe(true);
      await act(async () => {
        resolveFirst({
          status: "ok",
          fromSaveId: 80,
          toSaveId: 90,
          diff: {
            tracks: [],
            sections: [],
            samplesReplaced: [],
            truncated: false,
          },
        });
      });

      // Expanding a track on the new comparison fetches save:41 -> save:80.
      fireEvent.click(
        screen.getByRole("button", { name: /Show 1 Drums deep diff details/i })
      );
      await waitFor(() => {
        expect(screen.getByText("-9.0 dB")).toBeTruthy();
      });
      expect(screen.getByText("-4.0 dB")).toBeTruthy();
      expect(getSessionDeepDiffMock).toHaveBeenCalledTimes(2);
      expect(getSessionDeepDiffMock.mock.calls[1]?.slice(0, 3)).toEqual([
        812,
        "save:41",
        "save:80",
      ]);
    } finally {
      getSessionDeepDiffMock.mockImplementation(async () => ({
        status: "ok",
        fromSaveId: 80,
        toSaveId: 90,
        diff: {
          tracks: [],
          sections: [],
          samplesReplaced: [],
          truncated: false,
        },
      }));
    }
  });

  it("lazy-fetches deep diff on track expand in Overview tab with zero eager fetch", async () => {
    getSessionDeepDiffMock.mockImplementationOnce(async () => ({
      status: "ok",
      fromSaveId: 80,
      toSaveId: 90,
      diff: {
        tracks: [
          {
            id: null,
            name: "1 Drums",
            kind: "audio",
            status: "changed",
            mixer: {
              volumeDb: { from: -5, to: -2 },
              sends: [],
            },
            devices: [],
            clips: [],
            automation: [],
          },
        ],
        sections: [],
        samplesReplaced: [],
        truncated: false,
      },
    }));

    renderDrawer({ search: "studio=overview&session=812" });

    const trigger = await screen.findByRole("button", {
      name: /Show 1 Drums deep diff details/i,
    });
    expect(getSessionDeepDiffMock).not.toHaveBeenCalled();

    fireEvent.click(trigger);
    await waitFor(() => {
      expect(screen.getByText("-5.0 dB")).toBeTruthy();
    });
    expect(screen.getByText("-2.0 dB")).toBeTruthy();
    expect(getSessionDeepDiffMock).toHaveBeenCalledTimes(1);
    expect(getSessionDeepDiffMock.mock.calls[0]?.slice(0, 3)).toEqual([
      812,
      "save:80",
      "save:90",
    ]);
  });

  it("renders exactly one SheetHandle when opened as a bottom sheet on mobile", async () => {
    stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("767px"),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    stubGlobal("innerWidth", 375);

    renderDrawer({ search: "studio=overview&session=812" });

    await waitFor(() => {
      expect(screen.getByText("128 BPM")).toBeTruthy();
    });

    const content = document.querySelector('[data-slot="sheet-content"]');
    expect(content?.getAttribute("data-side")).toBe("bottom");
    expect(
      document.querySelectorAll('[data-slot="sheet-handle"]')
    ).toHaveLength(1);
  });

  it("does not reopen on browser Back after closing with Close button when CloseWatcher is unavailable", async () => {
    stubGlobal("CloseWatcher", undefined);
    window.location.href = "https://projammr.test/project/5/track/10";

    const entries: Array<{ url: string; state: unknown }> = [
      { url: "/project/5/track/all", state: { __NA: true } },
      { url: "/project/5/track/10", state: { __NA: true } },
    ];
    let index = 1;
    const origPush = window.history.pushState.bind(window.history);
    const origReplace = window.history.replaceState.bind(window.history);
    const origBack = window.history.back.bind(window.history);

    let rerenderDrawer: (() => void) | null = null;
    const syncWindow = () => {
      const cur = entries[index]!;
      origReplace(cur.state, "", cur.url);
      const parsed = new URL(cur.url, window.location.origin);
      currentSearch = parsed.search.replace(/^\?/, "");
    };
    syncWindow();

    const copyNext = (data: unknown) => {
      const cur = (entries[index]?.state ?? {}) as Record<string, unknown>;
      const merged: Record<string, unknown> =
        data && typeof data === "object"
          ? { ...(data as Record<string, unknown>) }
          : {};
      if (cur.__NA) merged.__NA = cur.__NA;
      return merged;
    };

    window.history.pushState = (
      data: unknown,
      _unused: string,
      url?: string | URL | null
    ) => {
      const nextUrl = url != null ? String(url) : entries[index]!.url;
      entries.splice(index + 1);
      entries.push({ url: nextUrl, state: copyNext(data) });
      index = entries.length - 1;
      syncWindow();
    };
    window.history.replaceState = (
      data: unknown,
      _unused: string,
      url?: string | URL | null
    ) => {
      const nextUrl = url != null ? String(url) : entries[index]!.url;
      entries[index] = { url: nextUrl, state: copyNext(data) };
      syncWindow();
      rerenderDrawer?.();
    };
    window.history.back = () => {
      if (index <= 0) return;
      index -= 1;
      syncWindow();
      window.dispatchEvent(
        new PopStateEvent("popstate", { state: entries[index]!.state })
      );
      rerenderDrawer?.();
    };

    try {
      currentSearch = "";
      const view = render(
        <TrackStudioDrawerHost
          projectId={5}
          trackId={10}
          trackTitle="Nightfall"
          studio={STUDIO_PROP}
          canEdit={true}
          viewerId="u1"
        />,
        { wrapper: Wrapper }
      );
      rerenderDrawer = () =>
        view.rerender(
          <TrackStudioDrawerHost
            projectId={5}
            trackId={10}
            trackTitle="Nightfall"
            studio={STUDIO_PROP}
            canEdit={true}
            viewerId="u1"
          />
        );

      // Open drawer with `w` hotkey.
      await act(async () => {
        fireEvent.keyDown(window, { key: "w" });
      });
      await waitFor(() => {
        expect(screen.getByText("128 BPM")).toBeTruthy();
      });
      // History has [track/all, E0 (?studio=overview), E1 (dismiss sentinel)].
      expect(index).toBe(2);

      // Close drawer via Close button.
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Close" }));
      });
      // Sentinel is popped and E0 is rewritten to bare /project/5/track/10.
      expect(index).toBe(1);
      expect(window.location.pathname + window.location.search).toBe(
        "/project/5/track/10"
      );

      // Pressing Back leaves the track page to /track/all instead of reopening Studio.
      await act(async () => {
        window.history.back();
      });
      expect(index).toBe(0);
      expect(window.location.pathname + window.location.search).toBe(
        "/project/5/track/all"
      );
    } finally {
      window.history.pushState = origPush;
      window.history.replaceState = origReplace;
      window.history.back = origBack;
    }
  });

  it("toggles main via setSessionMain without calling router.refresh() a second time and refetches from server", async () => {
    const unstarredRow: Session = { ...BASE_SESSION_ROW, main: false };
    const unstarredDetail: GetSession = { ...SESSION_DETAIL, main: false };

    try {
      renderDrawer({ search: "studio=overview&session=812" });

      const mainButton = await screen.findByRole("button", {
        name: "Main set",
      });
      expect(getTrackSessionsMock).toHaveBeenCalledTimes(1);
      expect(getSessionMock).toHaveBeenCalledTimes(1);

      getTrackSessionsMock.mockImplementationOnce(async () => [unstarredRow]);
      getSessionMock.mockImplementationOnce(async () => unstarredDetail);

      fireEvent.click(mainButton);

      await waitFor(() => {
        expect(screen.getByRole("button", { name: "Make main" })).toBeTruthy();
      });
      expect(setSessionMainMock).toHaveBeenCalledWith(812, false);
      expect(routerRefresh).not.toHaveBeenCalled();
      expect(getTrackSessionsMock).toHaveBeenCalledTimes(2);
      expect(getSessionMock).toHaveBeenCalledTimes(2);
    } finally {
      getTrackSessionsMock.mockImplementation(async () => [BASE_SESSION_ROW]);
      getSessionMock.mockImplementation(async () => SESSION_DETAIL);
    }
  });

  it("renames a session through useMutate() and updates from track-sessions refetch rather than hand-patching", async () => {
    const serverName = "ServerCanonical_v5.als";
    const renamedRow: Session = { ...BASE_SESSION_ROW, name: serverName };
    const renamedDetail: GetSession = { ...SESSION_DETAIL, name: serverName };

    try {
      renderDrawer({ search: "studio=overview&session=812" });
      await screen.findByText("128 BPM");

      fireEvent.click(screen.getByRole("button", { name: "Set actions" }));
      fireEvent.click(await screen.findByRole("menuitem", { name: /Rename/ }));

      const input = await screen.findByPlaceholderText("Set name");
      fireEvent.change(input, { target: { value: "TypedName_v5.als" } });

      getTrackSessionsMock.mockImplementationOnce(async () => [renamedRow]);
      getSessionMock.mockImplementationOnce(async () => renamedDetail);

      fireEvent.click(screen.getByRole("button", { name: "Save" }));

      await waitFor(() => {
        expect(screen.getByText(serverName)).toBeTruthy();
      });
      expect(screen.queryByText("TypedName_v5.als")).toBeNull();
      expect(sessionPatchMock).toHaveBeenCalledTimes(1);
      expect(sessionPatchMock.mock.calls[0]?.slice(1)).toEqual([
        812,
        { name: "TypedName_v5.als" },
      ]);
      expect(routerRefresh).toHaveBeenCalledTimes(1);
      expect(getTrackSessionsMock).toHaveBeenCalledTimes(2);
      expect(getSessionMock).toHaveBeenCalledTimes(2);
    } finally {
      getTrackSessionsMock.mockImplementation(async () => [BASE_SESSION_ROW]);
      getSessionMock.mockImplementation(async () => SESSION_DETAIL);
    }
  });

  it("unlinks a session through useMutate() and selects the next session from the refetched server list", async () => {
    const secondRow: Session = {
      ...BASE_SESSION_ROW,
      id: 813,
      name: "Sunrise_v1.als",
      main: false,
    };
    const historyUrls: string[] = [];
    const origReplaceState = window.history.replaceState.bind(window.history);
    window.history.replaceState = ((
      data: unknown,
      unused: string,
      url?: string | URL | null
    ) => {
      if (typeof url === "string") historyUrls.push(url);
      origReplaceState(data, unused, url);
    }) as typeof window.history.replaceState;

    getTrackSessionsMock
      .mockImplementationOnce(async () => [BASE_SESSION_ROW, secondRow])
      .mockImplementationOnce(async () => [secondRow]);

    try {
      renderDrawer({ search: "studio=overview&session=812" });
      await screen.findByText("128 BPM");
      expect(getSessionMock).toHaveBeenCalledTimes(1);

      fireEvent.click(screen.getByRole("button", { name: "Set actions" }));
      fireEvent.click(
        await screen.findByRole("menuitem", { name: /Unlink from this track/ })
      );

      await waitFor(() => {
        expect(historyUrls).toContain(
          "/project/5/track/10?studio=overview&session=813"
        );
      });
      expect(sessionPatchMock).toHaveBeenCalledTimes(1);
      expect(sessionPatchMock.mock.calls[0]?.slice(1)).toEqual([
        812,
        { trackId: null, main: false },
      ]);
      expect(routerRefresh).toHaveBeenCalledTimes(1);
      expect(getTrackSessionsMock).toHaveBeenCalledTimes(2);
      // Must not refetch the unlinked session detail.
      expect(getSessionMock).toHaveBeenCalledTimes(1);
    } finally {
      window.history.replaceState = origReplaceState;
      getTrackSessionsMock.mockImplementation(async () => [BASE_SESSION_ROW]);
    }
  });

  it("deletes the last session through useMutate() and closes the drawer when the refetched list is empty", async () => {
    const historyUrls: string[] = [];
    const origReplaceState = window.history.replaceState.bind(window.history);
    window.history.replaceState = ((
      data: unknown,
      unused: string,
      url?: string | URL | null
    ) => {
      if (typeof url === "string") historyUrls.push(url);
      origReplaceState(data, unused, url);
    }) as typeof window.history.replaceState;

    getTrackSessionsMock
      .mockImplementationOnce(async () => [BASE_SESSION_ROW])
      .mockImplementationOnce(async () => []);

    try {
      renderDrawer({ search: "studio=overview&session=812" });
      await screen.findByText("128 BPM");
      expect(getSessionMock).toHaveBeenCalledTimes(1);

      fireEvent.click(screen.getByRole("button", { name: "Set actions" }));
      fireEvent.click(
        await screen.findByRole("menuitem", { name: /Delete set/ })
      );
      const confirmBtn = await screen.findByRole("button", {
        name: "Delete",
      });
      fireEvent.click(confirmBtn);

      await waitFor(() => {
        expect(historyUrls).toContain("/project/5/track/10");
      });
      expect(sessionRemoveMock).toHaveBeenCalledTimes(1);
      expect(sessionRemoveMock.mock.calls[0]?.slice(1)).toEqual([812]);
      expect(routerRefresh).toHaveBeenCalledTimes(1);
      expect(getTrackSessionsMock).toHaveBeenCalledTimes(2);
      // Must not refetch the deleted session detail.
      expect(getSessionMock).toHaveBeenCalledTimes(1);
    } finally {
      window.history.replaceState = origReplaceState;
      getTrackSessionsMock.mockImplementation(async () => [BASE_SESSION_ROW]);
    }
  });

  it("offers another set beside a lone one, and tells several apart by their last save", async () => {
    renderDrawer({ search: "studio=overview&session=812" });
    await screen.findByText("128 BPM");
    fireEvent.click(screen.getByRole("button", { name: "Set" }));
    expect(
      await screen.findByRole("menuitem", { name: "Link existing set…" })
    ).toBeTruthy();
    expect(
      screen
        .getByRole("menuitem", { name: "Add a set by hand" })
        .getAttribute("href")
    ).toBe("/project/5/track/10/session/new");
    expect(screen.queryByRole("combobox", { name: "Set" })).toBeNull();
    cleanup();

    getTrackSessionsMock.mockResolvedValueOnce([
      {
        ...BASE_SESSION_ROW,
        lastSaveAt: "2026-09-14T10:00:00Z",
        saveCount: 3,
      } as TrackSession,
      {
        ...BASE_SESSION_ROW,
        id: 813,
        main: false,
        lastSaveAt: null,
        saveCount: 0,
      } as TrackSession,
    ]);
    renderDrawer({ search: "studio=overview&session=812" });
    const picker = await screen.findByRole("combobox", { name: "Set" });
    fireEvent.click(picker);
    const options = await screen.findAllByRole("option");
    expect(options[0]!.textContent).toMatch(
      /^Midnight_v4\.als \(Main\)saved .+ · 3 saves$/
    );
    expect(options[1]!.textContent).toBe("Midnight_v4.alsno saves yet");
  });

  it("shows a set added by hand as only what someone typed, and lets them add to it", async () => {
    getSessionMock.mockResolvedValueOnce({
      ...SESSION_DETAIL,
      daw: "manual",
      dawName: null,
      dawVersion: null,
      dawCapabilities: [],
      localFilepath: null,
      structure: null,
      samples: [],
      repoId: null,
      saveCount: 0,
      history: { ...SESSION_DETAIL.history, commits: 0, saves: 0 },
    });
    renderDrawer({ search: "studio=history&session=812" });

    expect(await screen.findByText("NOTES")).toBeTruthy();
    expect(screen.getByText("Added by hand")).toBeTruthy();
    expect(screen.queryByRole("tab")).toBeNull();
    expect(screen.queryByRole("button", { name: "Open in DAW" })).toBeNull();
    expect(screen.queryByText(/no structure|not scanned/i)).toBeNull();
  });

  it("renders ReadErrorState when loading a session fails and recovers on Try again", async () => {
    getSessionMock
      .mockImplementationOnce(async () => ({
        error: "Session not found",
        status: 404,
      }))
      .mockImplementationOnce(async () => SESSION_DETAIL);

    try {
      renderDrawer({ search: "studio=overview&session=812" });

      await waitFor(() => {
        expect(screen.getByText("Couldn't load this set.")).toBeTruthy();
      });
      expect(screen.getByRole("alert")).toBeTruthy();

      const retryButton = screen.getByRole("button", { name: "Try again" });
      fireEvent.click(retryButton);

      await waitFor(() => {
        expect(screen.getByText("128 BPM")).toBeTruthy();
      });
      expect(getSessionMock).toHaveBeenCalledTimes(2);
    } finally {
      getSessionMock.mockImplementation(async () => SESSION_DETAIL);
    }
  });

  it("registers openInDaw from TrackStudioRailBlock holder before the drawer is ever opened", async () => {
    getMyMachinesMock.mockResolvedValueOnce({
      machines: [{ id: "m1", name: "Studio Mac", online: true, repoIds: [3] }],
    });

    function ActionsProbe() {
      const actions = useTrackStudioActions();
      return (
        <button
          type="button"
          data-testid="palette-open-in-daw"
          disabled={!actions?.openInDaw}
          onClick={() => actions?.openInDaw?.()}
        >
          Open in DAW
        </button>
      );
    }

    currentSearch = "";
    render(
      <>
        <TrackStudioRailBlock studio={STUDIO_PROP} />
        <TrackStudioDrawer
          projectId={5}
          trackId={10}
          trackTitle="Nightfall"
          studio={STUDIO_PROP}
          canEdit={true}
          viewerId="u1"
        />
        <ActionsProbe />
      </>,
      { wrapper: Wrapper }
    );

    const btn = screen.getByTestId("palette-open-in-daw") as HTMLButtonElement;
    await waitFor(() => {
      expect(btn.disabled).toBe(false);
    });
    expect(getSessionPresenceMock).not.toHaveBeenCalled();

    fireEvent.click(btn);
    expect(openDeepLinkMock).toHaveBeenCalledWith("projammr://session/812");
  });

  it("closes the link dialog when SessionPicker calls onPicked", async () => {
    getTrackSessionsMock.mockResolvedValueOnce([]);
    renderDrawer({
      search: "studio=overview",
      studio: { ...STUDIO_PROP, sessionCount: 0, mainSession: null },
    });

    const linkBtn = await screen.findByRole("button", {
      name: /Link existing set/,
    });
    fireEvent.click(linkBtn);

    const pickBtn = await screen.findByRole("button", { name: "Pick session" });
    const dialog = pickBtn.closest("[data-slot='dialog-content']")!;
    expect(dialog.hasAttribute("data-open")).toBe(true);

    fireEvent.click(pickBtn);

    await waitFor(() => {
      expect(dialog.hasAttribute("data-closed")).toBe(true);
    });
  });

  it("builds /plugins device links with explicit origin matching pluginsPageHref", async () => {
    renderDrawer({ search: "studio=gear&session=812" });

    const serumLink = await screen.findByRole("link", { name: "Serum 2" });
    expect(serumLink.getAttribute("href")).toBe(
      pluginsPageHref(
        5,
        { origin: "plugin", device: "Serum 2" },
        DEFAULT_POLICIES.shell.inventoryDefaults.plugins
      )
    );

    fireEvent.click(screen.getByRole("button", { name: /1 built-in device/ }));
    const eqLink = await screen.findByRole("link", { name: "EQ Eight" });
    expect(eqLink.getAttribute("href")).toBe(
      pluginsPageHref(
        5,
        { origin: "builtin", device: "EQ Eight" },
        DEFAULT_POLICIES.shell.inventoryDefaults.plugins
      )
    );
  });

  it("pluralizes commit counts, and shows a set's files with somewhere to drop more", async () => {
    getSessionMock.mockResolvedValueOnce({
      ...SESSION_DETAIL,
      attachments: [
        {
          id: 99,
          name: "stem-pack.zip",
          assetPath: "./static/assets/stem-pack.zip",
          size: 4096,
        },
      ],
    } as unknown as GetSession);

    renderDrawer({ search: "studio=overview&session=812" });
    await screen.findByText("128 BPM");

    expect(screen.getByText("stem-pack.zip")).toBeTruthy();
    expect(document.querySelector("input[type=file]")).toBeTruthy();

    // History header shows "1 commit · 3 saves" (not "1 commits").
    cleanup();
    renderDrawer({ search: "studio=history&session=812" });
    expect(await screen.findByText(/1 commit · 3 saves/)).toBeTruthy();
  });

  it("renders server chips for slim history saves without meta and loads compare diffs on demand", async () => {
    const slimOlder = {
      ...SAVE_80,
      meta: undefined,
      hasMeta: true,
      dawVersion: "Live 12.1",
      previousId: null,
      chips: [{ label: "First save seen", kind: "first" as const }],
    } as unknown as SessionSave;
    const slimNewer = {
      ...SAVE_90,
      meta: undefined,
      hasMeta: true,
      dawVersion: "Live 12.1",
      previousId: 80,
      chips: [{ label: "tempo 124 → 128", kind: "tempo" as const }],
    } as unknown as SessionSave;
    const slimCommit = {
      ...MOCK_COMMITS[0]!,
      saves: [slimNewer],
      baselineSaveId: 80,
      chipsKnown: true,
      chips: [{ label: "tempo 124 → 128", kind: "tempo" as const }],
    } as unknown as SessionCommit;

    getSessionSavesMock.mockResolvedValueOnce([slimNewer, slimOlder]);
    getSessionCommitsMock.mockResolvedValueOnce([slimCommit]);

    renderDrawer({ search: "studio=history&session=812&from=80&to=90" });

    expect(
      (await screen.findAllByText("tempo 124 → 128")).length
    ).toBeGreaterThan(0);
    await waitFor(() => {
      expect(getSessionDiffMock).toHaveBeenCalledWith(
        812,
        expect.objectContaining({
          from: "save:80",
          to: "save:90",
          signal: expect.any(AbortSignal),
        })
      );
    });
    expect(diffSavesSpy).not.toHaveBeenCalled();
  });

  it("does not recompute buildCommits or diffSaves when toggling checkpoints or changing compare selection", async () => {
    const slimOlder = {
      ...SAVE_80,
      meta: undefined,
      hasMeta: true,
      dawVersion: "Live 12.1",
      previousId: null,
      chips: [{ label: "First save seen", kind: "first" as const }],
    } as unknown as SessionSave;
    const slimNewer = {
      ...SAVE_90,
      meta: undefined,
      hasMeta: true,
      dawVersion: "Live 12.1",
      previousId: 80,
      chips: [{ label: "tempo 124 → 128", kind: "tempo" as const }],
    } as unknown as SessionSave;
    const checkpointCommit = {
      ...MOCK_COMMITS[0]!,
      id: 40,
      hash: "cccc000000000000000000000000000000000000000000000000000000000000",
      message: "Auto checkpoint",
      kind: "checkpoint",
      saveHash: slimOlder.hash,
      parentHash: null,
      saves: [slimOlder],
      baselineSaveId: null,
      chipsKnown: true,
      chips: [{ label: "First save seen", kind: "first" as const }],
    } as unknown as SessionCommit;
    const namedCommit = {
      ...MOCK_COMMITS[0]!,
      id: 41,
      parentHash: checkpointCommit.hash,
      saves: [slimNewer],
      baselineSaveId: 80,
      chipsKnown: true,
      chips: [{ label: "tempo 124 → 128", kind: "tempo" as const }],
    } as unknown as SessionCommit;

    getSessionSavesMock.mockResolvedValueOnce([slimNewer, slimOlder]);
    getSessionCommitsMock.mockResolvedValueOnce([
      namedCommit,
      checkpointCommit,
    ]);

    const view = renderDrawer({ search: "studio=history&session=812" });
    expect(await screen.findByText("added strings")).toBeTruthy();
    expect(screen.getByText(/1 checkpoint · 2 saves/)).toBeTruthy();

    buildCommitsSpy.mockClear();
    diffSavesSpy.mockClear();

    // Toggle checkpoints=1
    currentSearch = "studio=history&session=812&checkpoints=1";
    view.rerender(
      <TrackStudioDrawer
        projectId={5}
        trackId={10}
        trackTitle="Nightfall"
        studio={STUDIO_PROP}
        canEdit={true}
        viewerId="u1"
      />
    );
    await waitFor(() => {
      expect(screen.queryByText(/1 checkpoint · 2 saves/)).toBeNull();
    });
    expect(buildCommitsSpy).not.toHaveBeenCalled();
    expect(diffSavesSpy).not.toHaveBeenCalled();

    // Change compare selection (from=80&to=90)
    currentSearch = "studio=history&session=812&checkpoints=1&from=80&to=90";
    view.rerender(
      <TrackStudioDrawer
        projectId={5}
        trackId={10}
        trackTitle="Nightfall"
        studio={STUDIO_PROP}
        canEdit={true}
        viewerId="u1"
      />
    );
    await waitFor(() => {
      expect(getSessionDiffMock).toHaveBeenCalledWith(
        812,
        expect.objectContaining({
          from: "save:80",
          to: "save:90",
          signal: expect.any(AbortSignal),
        })
      );
    });
    expect(buildCommitsSpy).not.toHaveBeenCalled();
    expect(diffSavesSpy).not.toHaveBeenCalled();
  });

  it("renders ReadErrorState instead of empty copy in History on ActionError or network rejection and retries only History", async () => {
    getSessionSavesMock
      .mockImplementationOnce(
        async () =>
          ({
            error: "Database unavailable",
            status: 503,
          }) as unknown as SessionSave[]
      )
      .mockImplementationOnce(async () => mockSaves);
    getSessionCommitsMock
      .mockImplementationOnce(async () => MOCK_COMMITS)
      .mockImplementationOnce(async () => {
        throw new Error("Network offline");
      })
      .mockImplementationOnce(async () => MOCK_COMMITS);

    try {
      renderDrawer({ search: "studio=history&session=812" });

      await waitFor(() => {
        expect(screen.getByText("Couldn't load session history.")).toBeTruthy();
      });
      expect(
        screen.getByText(
          "Your saves and commits are safe. Retry when your connection stabilizes."
        )
      ).toBeTruthy();
      expect(screen.queryByText("No saves recorded yet.")).toBeNull();

      // First retry hits a network rejection on commits -> stays in ReadErrorState.
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
      await waitFor(() => {
        expect(getSessionCommitsMock).toHaveBeenCalledTimes(2);
      });
      expect(screen.getByText("Couldn't load session history.")).toBeTruthy();
      expect(screen.queryByText("No saves recorded yet.")).toBeNull();

      // Second retry succeeds and renders the real commit log without re-fetching session/branches/repos/sessions.
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
      await waitFor(() => {
        expect(screen.getByText("added strings")).toBeTruthy();
      });
      expect(screen.queryByText("Couldn't load session history.")).toBeNull();
      expect(getSessionMock).toHaveBeenCalledTimes(1);
      expect(getSessionBranchesMock).toHaveBeenCalledTimes(1);
      expect(getTrackSessionsMock).toHaveBeenCalledTimes(1);
      expect(getTrackReposMock).toHaveBeenCalledTimes(1);
    } finally {
      getSessionSavesMock.mockImplementation(async () => mockSaves);
      getSessionCommitsMock.mockImplementation(async () => MOCK_COMMITS);
    }
  });

  it("renders ReadErrorState in Overview on saves/commits failure while keeping loaded metadata visible and retries only Overview", async () => {
    getSessionSavesMock
      .mockImplementationOnce(async () => {
        throw new Error("Connection reset");
      })
      .mockImplementationOnce(async () => mockSaves);

    try {
      renderDrawer({ search: "studio=overview&session=812" });

      await waitFor(() => {
        expect(
          screen.getByText("Couldn't load recent saves and commits.")
        ).toBeTruthy();
      });
      // Session metadata and repository section remain visible.
      expect(screen.getByText("128 BPM")).toBeTruthy();
      expect(screen.getByText("REPOSITORY")).toBeTruthy();

      fireEvent.click(screen.getByRole("button", { name: "Try again" }));

      await waitFor(() => {
        expect(
          screen.queryByText("Couldn't load recent saves and commits.")
        ).toBeNull();
      });
      expect(getSessionSavesMock).toHaveBeenCalledTimes(2);
      expect(getSessionMock).toHaveBeenCalledTimes(1);
      expect(getTrackReposMock).toHaveBeenCalledTimes(1);
    } finally {
      getSessionSavesMock.mockImplementation(async () => mockSaves);
    }
  });

  it("renders inline ReadErrorState for Branches, Sessions, and Repos failures with independent per-section retry", async () => {
    const recoveredBranches: SessionBranch[] = [
      {
        id: 1,
        name: "main",
        headCommitHash: "deadbeef1234",
        isCurrent: true,
        lastCommitAt: "2026-09-14T10:05:00.000Z",
        lastSaveAt: "2026-09-14T10:00:00.000Z",
        commitCount: 1,
        saveCount: 3,
      },
    ];

    getTrackSessionsMock
      .mockImplementationOnce(
        async () =>
          ({ error: "Sessions failed", status: 500 }) as unknown as Session[]
      )
      .mockImplementationOnce(async () => [BASE_SESSION_ROW]);
    getTrackReposMock
      .mockImplementationOnce(async () => {
        throw new Error("Repos network error");
      })
      .mockImplementationOnce(async () => MOCK_REPOS);
    getSessionBranchesMock
      .mockImplementationOnce(
        async () =>
          ({
            error: "Branches failed",
            status: 500,
          }) as unknown as SessionBranch[]
      )
      .mockImplementationOnce(async () => recoveredBranches);

    try {
      renderDrawer({ search: "studio=overview&session=812" });

      await waitFor(() => {
        expect(screen.getByText("Couldn't load linked DAW sets.")).toBeTruthy();
        expect(screen.getByText("Couldn't load branches.")).toBeTruthy();
        expect(
          screen.getByText("Couldn't load repository details.")
        ).toBeTruthy();
      });
      // Session detail and overview metadata remain interactive.
      expect(screen.getByText("128 BPM")).toBeTruthy();

      // Retry only Branches first.
      const branchesAlert = screen
        .getByText("Couldn't load branches.")
        .closest('[role="alert"]')!;
      fireEvent.click(
        branchesAlert.querySelector("button") as HTMLButtonElement
      );

      await waitFor(() => {
        expect(screen.queryByText("Couldn't load branches.")).toBeNull();
        expect(
          screen.getByRole("button", { name: "Branch: main" })
        ).toBeTruthy();
      });
      expect(getSessionBranchesMock).toHaveBeenCalledTimes(2);
      expect(getTrackSessionsMock).toHaveBeenCalledTimes(1);
      expect(getTrackReposMock).toHaveBeenCalledTimes(1);
      expect(getSessionMock).toHaveBeenCalledTimes(1);

      // Retry Repos.
      const reposAlert = screen
        .getByText("Couldn't load repository details.")
        .closest('[role="alert"]')!;
      fireEvent.click(reposAlert.querySelector("button") as HTMLButtonElement);

      await waitFor(() => {
        expect(
          screen.queryByText("Couldn't load repository details.")
        ).toBeNull();
        expect(screen.getByText("midnight-repo · main")).toBeTruthy();
      });
      expect(getTrackReposMock).toHaveBeenCalledTimes(2);
      expect(getTrackSessionsMock).toHaveBeenCalledTimes(1);

      // Retry Sessions.
      const sessionsAlert = screen
        .getByText("Couldn't load linked DAW sets.")
        .closest('[role="alert"]')!;
      fireEvent.click(
        sessionsAlert.querySelector("button") as HTMLButtonElement
      );

      await waitFor(() => {
        expect(screen.queryByText("Couldn't load linked DAW sets.")).toBeNull();
      });
      expect(getTrackSessionsMock).toHaveBeenCalledTimes(2);
    } finally {
      getTrackSessionsMock.mockImplementation(async () => [BASE_SESSION_ROW]);
      getTrackReposMock.mockImplementation(async () => MOCK_REPOS);
      getSessionBranchesMock.mockImplementation(async () => []);
    }
  });

  it("renders inline ReadErrorState for all-branch commits failure on multi-branch History while keeping commit log visible", async () => {
    const multiBranches: SessionBranch[] = [
      {
        id: 1,
        name: "main",
        headCommitHash: "deadbeef1234",
        isCurrent: true,
        lastCommitAt: "2026-09-14T10:05:00.000Z",
        lastSaveAt: "2026-09-14T10:00:00.000Z",
        commitCount: 1,
        saveCount: 3,
      },
      {
        id: 2,
        name: "alt",
        headCommitHash: "cafebabe5678",
        isCurrent: false,
        lastCommitAt: "2026-09-15T10:05:00.000Z",
        lastSaveAt: "2026-09-15T10:00:00.000Z",
        commitCount: 1,
        saveCount: 1,
      },
    ];

    let allBranchAttempts = 0;
    getSessionBranchesMock.mockImplementation(async () => multiBranches);
    getSessionCommitsMock.mockImplementation(
      async (_id?: number, opts?: { branch?: string }) => {
        if (!opts?.branch) {
          allBranchAttempts += 1;
          if (allBranchAttempts === 1) {
            return {
              error: "Branch graph failed",
              status: 500,
            } as unknown as SessionCommit[];
          }
          return MOCK_COMMITS;
        }
        return MOCK_COMMITS;
      }
    );

    try {
      renderDrawer({ search: "studio=history&session=812" });

      await waitFor(() => {
        expect(screen.getByText("Couldn't load branch graph.")).toBeTruthy();
      });
      // Branch-scoped commit log stays visible and interactive.
      expect(screen.getByText("added strings")).toBeTruthy();

      fireEvent.click(screen.getByRole("button", { name: "Try again" }));

      await waitFor(() => {
        expect(screen.queryByText("Couldn't load branch graph.")).toBeNull();
        expect(
          screen.getByRole("group", { name: "Branch commit graph" })
        ).toBeTruthy();
      });
      expect(allBranchAttempts).toBe(2);
    } finally {
      getSessionBranchesMock.mockImplementation(async () => []);
      getSessionCommitsMock.mockImplementation(async () => MOCK_COMMITS);
    }
  });

  for (const { tab, errorText, loaded } of [
    {
      tab: "history",
      errorText: "Couldn't load session history.",
      loaded: "added strings",
    },
    {
      tab: "overview",
      errorText: "Couldn't load recent saves and commits.",
      loaded: /2 Strings/,
    },
  ]) {
    it(`reloads ${tab} for a branch that loaded before another branch's read failed`, async () => {
      const branches = ["main", "alt"].map((name, index) => ({
        id: index + 1,
        name,
        headCommitHash: "deadbeef1234",
        isCurrent: index === 0,
        lastCommitAt: "2026-09-14T10:05:00.000Z",
        lastSaveAt: "2026-09-14T10:00:00.000Z",
        commitCount: 1,
        saveCount: 3,
      })) satisfies SessionBranch[];
      const branchReads: string[] = [];
      getSessionBranchesMock.mockImplementation(async () => branches);
      getSessionSavesMock.mockImplementation(async () =>
        mockSaves.map((save) => ({ ...save, branch: "alt" }))
      );
      getSessionCommitsMock.mockImplementation(
        async (_id?: number, opts?: { branch?: string }) => {
          if (opts?.branch) branchReads.push(opts.branch);
          if (opts?.branch === "main") {
            return {
              error: "Database unavailable",
              status: 503,
            } as unknown as SessionCommit[];
          }
          return MOCK_COMMITS;
        }
      );

      try {
        const { rerender } = renderDrawer({
          search: `studio=${tab}&session=812&branch=alt`,
        });
        const showBranch = async (branch: string) => {
          currentSearch = `studio=${tab}&session=812&branch=${branch}`;
          await act(async () => {
            rerender(
              <TrackStudioDrawer
                projectId={5}
                trackId={10}
                trackTitle="Nightfall"
                studio={STUDIO_PROP}
                canEdit={true}
                viewerId="u1"
              />
            );
          });
        };
        await waitFor(() => {
          expect(screen.getAllByText(loaded).length).toBeGreaterThan(0);
        });

        await showBranch("main");
        await waitFor(() => {
          expect(screen.getByText(errorText)).toBeTruthy();
        });

        await showBranch("alt");
        await waitFor(() => {
          expect(screen.getAllByText(loaded).length).toBeGreaterThan(0);
        });
        expect(screen.queryByText(errorText)).toBeNull();
        expect(branchReads.at(-1)).toBe("alt");
      } finally {
        getSessionBranchesMock.mockImplementation(async () => []);
        getSessionSavesMock.mockImplementation(async () => mockSaves);
        getSessionCommitsMock.mockImplementation(async () => MOCK_COMMITS);
      }
    });
  }

  it("does not cache failed History reads so switching away and returning automatically retries", async () => {
    getSessionSavesMock
      .mockImplementationOnce(
        async () =>
          ({
            error: "Transient error",
            status: 503,
          }) as unknown as SessionSave[]
      )
      .mockImplementation(async () => mockSaves);

    try {
      const { rerender } = renderDrawer({
        search: "studio=history&session=812",
      });

      await waitFor(() => {
        expect(screen.getByText("Couldn't load session history.")).toBeTruthy();
      });

      // Switch to Overview, then back to History -> automatically retries History!
      currentSearch = "studio=overview&session=812";
      await act(async () => {
        rerender(
          <TrackStudioDrawer
            projectId={5}
            trackId={10}
            trackTitle="Nightfall"
            studio={STUDIO_PROP}
            canEdit={true}
            viewerId="u1"
          />
        );
      });
      await waitFor(() => {
        expect(screen.getByText("128 BPM")).toBeTruthy();
      });

      currentSearch = "studio=history&session=812";
      await act(async () => {
        rerender(
          <TrackStudioDrawer
            projectId={5}
            trackId={10}
            trackTitle="Nightfall"
            studio={STUDIO_PROP}
            canEdit={true}
            viewerId="u1"
          />
        );
      });
      await waitFor(() => {
        expect(screen.getByText("added strings")).toBeTruthy();
      });
      expect(screen.queryByText("Couldn't load session history.")).toBeNull();
    } finally {
      getSessionSavesMock.mockImplementation(async () => mockSaves);
    }
  });

  it("counts the rail's saves as the lists do, leaving commits to the history tab", () => {
    render(<TrackStudioRailBlock studio={STUDIO_PROP} />, { wrapper: Wrapper });
    expect(screen.getByText(/^1 set · 3 saves · saved /)).toBeTruthy();
    expect(screen.queryByText(/commit/)).toBeNull();
  });

  it("truncates eyebrow trackTitle, bounds session SelectTrigger, and enables horizontal scroll on the tab bar", async () => {
    const secondSession: Session = {
      ...BASE_SESSION_ROW,
      id: 813,
      name: "Alternate_Very_Long_Live_Performance_Arrangement_Master_Final.als",
      main: false,
    };
    getTrackSessionsMock.mockResolvedValueOnce([
      BASE_SESSION_ROW,
      secondSession,
    ]);

    renderDrawer({ search: "studio=overview&session=812" });

    const eyebrowLabel = await screen.findByText("STUDIO / DAW");
    expect(eyebrowLabel.className).toContain("shrink-0");

    const eyebrowTrackTitle = screen.getByRole("button", {
      name: "Nightfall",
    });
    expect(eyebrowTrackTitle.className).toContain("min-w-0");
    expect(eyebrowTrackTitle.className).toContain("truncate");

    await waitFor(() => {
      const trigger = document.querySelector<HTMLElement>(
        '[data-slot="select-trigger"]'
      );
      expect(trigger).not.toBeNull();
      expect(trigger!.className).toContain("max-w-[min(100%,18rem)]");
      expect(trigger!.className).toContain("min-w-0");
    });

    const tablist = screen.getByRole("tablist");
    expect(tablist.className).toContain(
      "group-data-horizontal/tabs:max-w-full"
    );
    expect(tablist.className).toContain(
      "group-data-horizontal/tabs:overflow-x-auto"
    );
    expect(tablist.className).toContain(
      "group-data-horizontal/tabs:overflow-y-hidden"
    );
  });
});
