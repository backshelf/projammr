import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import * as clientApi from "@/lib/client-api";
import { CopyTextProvider } from "@/components/copy-text/CopyTextProvider";
import type { CommentBackend } from "@/components/comments/comment-backend";
import { PlayerStoreContext } from "@/components/music-player/player-hooks";
import type {
  PlayerActions,
  PlayerSnapshot,
  PlayerStore,
} from "@/components/music-player/player-store";
import { ProjectProvider } from "@/hooks/use-project-role";
import { DEFAULT_POLICIES } from "@/lib/policies/policies";
import { policiesFrom } from "@/lib/policies/from-settings";
import { PoliciesProvider } from "@/lib/policies/provider";
import { effectiveSettings } from "@/lib/settings/effective";
import { SettingsProvider } from "@/lib/settings/provider";
import type { MemberRole, TrackAudioWithAsset } from "@workspace/api/api";
import { TooltipProvider } from "@workspace/ui/components/tooltip";
import type { ReactNode } from "react";

mock.module("@/actions/assets", () => ({
  attachAssetTo: mock(),
  deleteAsset: mock(async () => ({ ok: true })),
  detachAssetFrom: mock(async () => ({ ok: true })),
}));
mock.module("@/actions/track-audios", () => ({
  getCandidateAudios: mock(async () => []),
  linkTrackAudios: mock(async () => ({ analysisJobIds: [] })),
  unlinkTrackAudio: mock(async () => ({ ok: true })),
  setPrimaryTrackAudio: mock(async () => ({ ok: true })),
  unpinPrimaryTrackAudio: mock(async () => ({ ok: true })),
  editTrackAudio: mock(async () => ({ ok: true })),
  analyseTrackAudio: mock(async () => ({ jobId: 1 })),
}));
mock.module("@/actions/comments", () => ({
  createComment: mock(),
  deleteComment: mock(),
  getCommentsForTarget: mock(),
  reopenComment: mock(),
  resolveComment: mock(),
  updateComment: mock(),
}));
mock.module("@/actions/sharelinks", () => ({
  getSharelink: mock(),
  listSharelinks: mock(async () => []),
  createSharelink: mock(),
  getShareOptions: mock(async () => []),
  updateSharelink: mock(),
  updateSharelinkTracks: mock(),
  convertSharelink: mock(),
  deleteSharelink: mock(),
  getShareComments: mock(),
  createShareComment: mock(),
  updateShareComment: mock(),
  deleteShareComment: mock(),
}));

const playAt = mock();
const endCompare = mock();
const playNext = mock();
const enqueue = mock();
const retry = mock();
let mockLoadError: { assetId: number; message: string } | null = null;

function createMockStore(): PlayerStore {
  const snapshot = (): PlayerSnapshot =>
    ({
      current: null,
      upcoming: [],
      isPlaying: false,
      duration: 0,
      loadError: mockLoadError,
      prefs: { volume: 1, muted: false, shuffle: false, repeat: "off" },
      volumeControllable: true,
      compare: null,
      compareProgress: 0,
      analyser: null,
      routed: false,
      lab: { phase: "idle", settings: {}, targetLufs: -14 },
      bounce: null,
    }) as unknown as PlayerSnapshot;

  return {
    subscribe: () => () => {},
    getSnapshot: snapshot,
    getServerSnapshot: snapshot,
    getProgress: () => 0,
    subscribeProgress: () => () => {},
    actions: {
      playAt,
      endCompare,
      playNext,
      enqueue,
      retry,
      playNow: mock(),
      seek: mock(),
    } as unknown as PlayerActions,
  } as unknown as PlayerStore;
}

const makeAudio = (
  over: Partial<TrackAudioWithAsset> = {}
): TrackAudioWithAsset =>
  ({
    id: 1,
    trackId: 10,
    assetId: 100,
    version: 1,
    isPrimary: true,
    primaryPinned: true,
    lufs: -8.7,
    truePeakDb: 0.4,
    durationMs: 120_000,
    duplicateOfId: null,
    spectrogramKey: "spec/1.png",
    bouncedFrom: {
      saveId: 90,
      sessionId: 812,
      sessionName: "Nightfall.als",
      newer: null,
      savedAt: "2026-09-14T10:00:00.000Z",
      commit: {
        id: 41,
        message: "fix to track names",
        committedAt: "2026-09-14T10:05:00.000Z",
        branch: "main",
        kind: "user",
      },
    },
    analysisOutstanding: false,
    asset: {
      id: 100,
      projectId: 5,
      name: "mix-v1.flac",
      assetPath: "audio/100.flac",
      createdAt: "2026-09-01T10:00:00.000Z",
      localFileCreatedAt: null,
    },
    ...over,
  }) as unknown as TrackAudioWithAsset;

const AUDIO = makeAudio();
let selectedAudio: TrackAudioWithAsset | null = AUDIO;
let mockComments: unknown[] = [{ id: 1, resolvedAt: "2026-09-02T00:00:00Z" }];
let mockCommentsOpen = false;

mock.module("@/components/track-audio/TrackAudioContext", () => ({
  useTrackAudio: () => ({
    audios: selectedAudio ? [selectedAudio] : [],
    primaryAudio: selectedAudio,
    picked: selectedAudio,
    selected: selectedAudio,
    setSelectedAudioId: mock(),
    comments: mockComments,
    commentMarks: [],
    reloadComments: mock(),
    registerScrollTarget: mock(),
    scrollToComment: mock(),
    commentsOpen: mockCommentsOpen,
    linkedCommentId: null,
    compose: mock(),
    composerRef: { current: null },
    composingRef: { current: false },
    setCommentsOpen: (open: boolean) => {
      mockCommentsOpen = open;
    },
  }),
}));

mock.module("@/lib/client-api", () => ({
  ...clientApi,
  clientGetTrackAudioMeasure: mock(async (_id: number, measure: string) =>
    measure === "clipping" ? [] : [-14, -12, -10]
  ),
  clientGetTrackAudioDiff: mock(async () => null),
}));

const { CommentBackendProvider } =
  await import("@/components/comments/comment-backend");
const { TrackAudioSection } = await import("./TrackAudioSection");
const { VersionUploadsContext } = await import("./version-uploads-context");

const uploads = {
  queue: { uploads: [], upload: mock(), retry: mock(), dismiss: mock() },
  openPicker: mock(),
  uploadVersions: mock(),
  sortFiles: mock(),
  editWords: mock(),
};
const renderForEditor = () =>
  render(
    <VersionUploadsContext value={uploads}>
      <TrackAudioSection trackId={10} title="Nightfall" artists={[]} />
    </VersionUploadsContext>,
    { wrapper: Wrapper }
  );

const commentBackend = {
  list: mock(),
  create: mock(),
  update: mock(),
  remove: mock(),
} as unknown as CommentBackend;

function makeWrapper(role: MemberRole = "editor") {
  return function Wrapper({ children }: { children: ReactNode }) {
    const initial = effectiveSettings({}, "v1");
    return (
      <CopyTextProvider>
        <ProjectProvider project={{ id: 5, name: "Demo", role }}>
          <SettingsProvider initial={initial} userId="u1">
            <PoliciesProvider
              policies={{
                ...DEFAULT_POLICIES,
                ...policiesFrom(initial.values),
              }}
            >
              <PlayerStoreContext value={createMockStore()}>
                <CommentBackendProvider backend={commentBackend}>
                  <TooltipProvider>{children}</TooltipProvider>
                </CommentBackendProvider>
              </PlayerStoreContext>
            </PoliciesProvider>
          </SettingsProvider>
        </ProjectProvider>
      </CopyTextProvider>
    );
  };
}

const Wrapper = makeWrapper("editor");

afterEach(() => {
  cleanup();
  selectedAudio = AUDIO;
  mockComments = [{ id: 1, resolvedAt: "2026-09-02T00:00:00Z" }];
  mockCommentsOpen = false;
  mockLoadError = null;
  uploads.openPicker.mockClear();
  uploads.uploadVersions.mockClear();
  uploads.editWords.mockClear();
  playAt.mockClear();
  endCompare.mockClear();
  playNext.mockClear();
  enqueue.mockClear();
  retry.mockClear();
});

describe("TrackAudioSection", () => {
  it("puts New version in reach on the page and in the version's menu", () => {
    renderForEditor();

    fireEvent.click(screen.getByRole("button", { name: "New version" }));
    expect(uploads.openPicker).toHaveBeenCalledTimes(1);

    fireEvent.click(
      screen.getByRole("button", { name: "More version actions" })
    );
    fireEvent.click(
      screen.getByRole("menuitem", { name: "Upload new version…" })
    );
    expect(uploads.openPicker).toHaveBeenCalledTimes(2);
  });

  it("takes the first version dropped on the empty box", () => {
    selectedAudio = null;
    const { container } = renderForEditor();
    const file = new File(["x"], "mix.wav", { type: "audio/wav" });
    fireEvent.change(container.querySelector("input[type=file]")!, {
      target: { files: [file] },
    });
    expect(uploads.uploadVersions).toHaveBeenCalledWith([file]);
  });

  it("shows a version's label and note, and what its set gained since", () => {
    selectedAudio = makeAudio({
      label: "Vocal up",
      note: "Less reverb",
      bouncedFrom: {
        ...AUDIO.bouncedFrom!,
        newer: { commits: 3, saveId: 97 },
      },
    });
    renderForEditor();

    expect(screen.getByText("Vocal up")).toBeTruthy();
    expect(screen.getByText(/Less reverb/)).toBeTruthy();
    const link = screen.getByRole("link", {
      name: "Set has 3 newer commits since this bounce",
    });
    expect(link.getAttribute("href")).toBe(
      "/project/5/track/10?studio=history&session=812&branch=main&from=90&to=97"
    );
  });

  it("hides strips behind the Analysis disclosure by default and opens via HeightReveal", () => {
    render(<TrackAudioSection trackId={10} title="Nightfall" artists={[]} />, {
      wrapper: Wrapper,
    });

    const analysisButton = screen.getByRole("button", { name: /analysis/i });
    expect(analysisButton.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("group", { name: "Strips" })).toBeNull();

    fireEvent.click(analysisButton);
    expect(analysisButton.getAttribute("aria-expanded")).toBe("true");
    const strips = screen.getByRole("group", { name: "Strips" });
    expect(
      within(strips)
        .getByRole("button", { name: "Loudness" })
        .getAttribute("aria-pressed")
    ).toBe("true");
  });

  it("renders version trigger, Studio commit link, overflow actions, and keeps trigger label aligned when version is missing", () => {
    const { unmount } = render(
      <TrackAudioSection trackId={10} title="Nightfall" artists={[]} />,
      { wrapper: Wrapper }
    );

    expect(screen.queryByRole("button", { name: "Unpin" })).toBeNull();

    const versionTrigger = screen.getByRole("button", {
      name: /Choose a version/,
    });
    expect(versionTrigger.getAttribute("aria-label")).toBe(
      "v1 mix-v1.flac — Choose a version"
    );
    expect(versionTrigger.textContent).toBe("v1 mix-v1.flac");
    expect(screen.getByText(/^1 Sept? 2026$/)).toBeTruthy();

    const commitLink = screen.getByRole("link", {
      name: "from Nightfall.als, 'fix to track names'",
    });
    expect(commitLink.getAttribute("href")).toBe(
      "/project/5/track/10?studio=history&session=812&branch=main&to=90"
    );

    fireEvent.click(
      screen.getByRole("button", { name: "More version actions" })
    );
    expect(screen.getByRole("menuitem", { name: "Play next" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "Add to queue" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "Download" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "Share" })).toBeTruthy();
    expect(
      screen.getByRole("menuitem", { name: "Manage versions…" })
    ).toBeTruthy();

    unmount();
    selectedAudio = makeAudio({ version: undefined });
    render(<TrackAudioSection trackId={10} title="Nightfall" artists={[]} />, {
      wrapper: Wrapper,
    });
    const missingTrigger = screen.getByRole("button", {
      name: /Choose a version/,
    });
    expect(missingTrigger.getAttribute("aria-label")).toBe(
      "— mix-v1.flac — Choose a version"
    );
    expect(missingTrigger.textContent).toBe("— mix-v1.flac");
  });

  it("adds a title tooltip and min-w-28 floor on the selected version filename so it never crushes", () => {
    selectedAudio = makeAudio({
      asset: {
        ...AUDIO.asset,
        name: "wantugone 0212 glitches.flac",
      },
    });
    render(<TrackAudioSection trackId={10} title="Nightfall" artists={[]} />, {
      wrapper: Wrapper,
    });

    const filename = screen.getByText("wantugone 0212 glitches.flac");
    expect(filename.getAttribute("title")).toBe("wantugone 0212 glitches.flac");
    expect(filename.className).toContain("min-w-28");
    expect(filename.className).toContain("truncate");
  });

  it("wires playAt into AudioCommentPanel so timecode stamps work before the version is loaded", async () => {
    mockCommentsOpen = true;
    mockComments = [
      {
        id: 22,
        content: "Vocal bright here",
        positionMs: 112_000,
        createdAt: "2026-09-02T00:00:00Z",
        updatedAt: "2026-09-02T00:00:00Z",
        resolvedAt: null,
        resolver: null,
        user: { id: "u1", name: "Alex", image: null },
        viewerCan: { amend: false, resolve: false },
        replies: [],
      },
    ];

    render(<TrackAudioSection trackId={10} title="Nightfall" artists={[]} />, {
      wrapper: Wrapper,
    });

    const stamp = await screen.findByRole("button", { name: /1:52/ });
    fireEvent.click(stamp);
    expect(playAt).toHaveBeenCalledTimes(1);
    expect(playAt.mock.calls[0]?.[1]).toBe(112);
  });

  it("opens ShareDialog from VersionOverflowMenu for editors and hides Share for viewers", async () => {
    const { unmount } = render(
      <TrackAudioSection trackId={10} title="Nightfall" artists={[]} />,
      { wrapper: Wrapper }
    );

    fireEvent.click(
      screen.getByRole("button", { name: "More version actions" })
    );
    fireEvent.click(screen.getByRole("menuitem", { name: "Share" }));

    expect(
      await screen.findByRole("button", { name: "Create link" })
    ).toBeTruthy();
    expect(
      screen.getByText(/Anyone holding the link can play this track/i)
    ).toBeTruthy();

    unmount();
    render(<TrackAudioSection trackId={10} title="Nightfall" artists={[]} />, {
      wrapper: makeWrapper("viewer"),
    });

    fireEvent.click(
      screen.getByRole("button", { name: "More version actions" })
    );
    expect(screen.queryByRole("menuitem", { name: "Share" })).toBeNull();
    expect(
      screen.queryByRole("menuitem", { name: "Manage versions…" })
    ).toBeNull();
  });

  it("renders an inline load error alert with Retry in the waveform slot when the selected version fails and ignores errors for other assets", () => {
    mockLoadError = { assetId: 999, message: "decode failed" };
    const { unmount } = render(
      <TrackAudioSection trackId={10} title="Nightfall" artists={[]} />,
      { wrapper: Wrapper }
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Play Nightfall from the waveform" })
    ).toBeTruthy();
    unmount();

    mockLoadError = { assetId: AUDIO.assetId, message: "decode failed" };
    render(<TrackAudioSection trackId={10} title="Nightfall" artists={[]} />, {
      wrapper: Wrapper,
    });

    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain(
      "This audio can't be played right now."
    );
    expect(alert.className).toContain("h-20");
    expect(
      screen.queryByRole("button", { name: "Play Nightfall from the waveform" })
    ).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(retry).toHaveBeenCalledTimes(1);
  });
});
