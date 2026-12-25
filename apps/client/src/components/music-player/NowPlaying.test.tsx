import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import { expectLabelInName } from "@workspace/test/label-in-name";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { CommentWithReplies } from "@workspace/api/api";
import type {
  PlayerActions,
  PlayerSnapshot,
  PlayerStore,
} from "@/components/music-player/player-store";
import type { MusicPlayerTrack } from "@/components/music-player/types";
import { CopyTextProvider } from "@/components/copy-text/CopyTextProvider";
import { DEFAULT_LAB } from "@/lib/dsp/lab-settings";
import { DEFAULT_POLICIES } from "@/lib/policies/policies";
import { PoliciesProvider } from "@/lib/policies/provider";
import { MotionProvider } from "@workspace/ui/components/motion-provider";
import { TooltipProvider } from "@workspace/ui/components/tooltip";
import type { ReactNode } from "react";

let mockNowPlayingView: "player" | "queue" | "lab" | "comments" = "comments";
let mockIsMobile = true;
const mockSetOpen = mock();
const mockSetView = mock();

mock.module("server-only", () => ({}));
mock.module("next/navigation", () => ({
  useRouter: () => ({ push: mock(), replace: mock() }),
  usePathname: () => "/project/1",
  useParams: () => ({ projectId: "1" }),
}));
mock.module("@/components/navigation/AppLink", () => ({
  AppLink: ({
    href,
    children,
    className,
    onClick,
  }: {
    href: string;
    children: ReactNode;
    className?: string;
    onClick?: () => void;
  }) => (
    <a href={href} className={className} onClick={onClick}>
      {children}
    </a>
  ),
}));
mock.module("@/components/commands/provider", () => ({
  useCommandScope: () => {},
  useInCommandRegistry: () => false,
  useCommandKey: () => undefined,
}));
mock.module("@workspace/ui/hooks/use-mobile", () => ({
  MOBILE_BREAKPOINT: 768,
  useIsMobile: () => mockIsMobile,
}));
mock.module("@/components/music-player/now-playing-context", () => ({
  useNowPlaying: () => ({
    open: true,
    setOpen: mockSetOpen,
    view: mockNowPlayingView,
    setView: mockSetView,
    fromCover: false,
    coverInSheet: false,
    openFromCover: mock(),
  }),
  useNowPlayingOpen: () => true,
  useCloseNowPlaying: () => mockSetOpen,
}));
let mockVersionSwitch: {
  audios: { id: number; version: number; isPrimary: boolean }[] | null;
  select: ReturnType<typeof mock>;
  available: boolean;
} = {
  audios: null,
  select: mock(),
  available: false,
};

mock.module("@/components/track-audio/use-version-switch", () => ({
  useVersionSwitch: () => mockVersionSwitch,
}));

const { CommentBackendProvider } =
  await import("@/components/comments/comment-backend");
const { PlayerStoreContext, showsRoutedNotice } =
  await import("@/components/music-player/player-hooks");
const { resetDrafts } = await import("@/components/comments/comment-drafts");
const { NowPlayingComments } =
  await import("@/components/music-player/NowPlayingComments");
const { KeyboardMiniBar } =
  await import("@/components/music-player/KeyboardMiniBar");
const { default: NowPlaying } =
  await import("@/components/music-player/NowPlaying");
const { Scrub } = await import("@/components/music-player/Scrub");

const seek = mock();
const togglePlay = mock();
const requestAnalysis = mock();
let progressSeconds = 42.3;

function makeStore(
  duration = 180,
  overrides: {
    current?: MusicPlayerTrack | null;
    isPlaying?: boolean;
    routed?: boolean;
    compare?: PlayerSnapshot["compare"];
  } = {}
): PlayerStore {
  const snapshot: PlayerSnapshot = {
    current: overrides.current ?? null,
    upcoming: [],
    origin: null,
    isPlaying: overrides.isPlaying ?? true,
    duration,
    loadError: null,
    prefs: { volume: 1, muted: false, repeat: "off", shuffle: false },
    volumeControllable: true,
    compare: overrides.compare ?? null,
    analyser: null,
    routed: overrides.routed ?? false,
    lab: {
      settings: DEFAULT_LAB,
      phase: "off",
      fraction: 0,
      reason: null,
      retryable: false,
      source: "original",
      pinned: false,
      bypass: false,
      targetLufs: -14,
    },
    bounce: null,
    compareProgress: 0,
  };
  return {
    subscribe: () => () => {},
    getSnapshot: () => snapshot,
    getServerSnapshot: () => snapshot,
    subscribeProgress: () => () => {},
    getProgress: () => progressSeconds,
    subscribeLoudness: () => () => {},
    subscribeSpectrum: () => () => {},
    subscribeGr: () => () => {},
    subscribeNotices: () => () => {},
    actions: {
      seek,
      togglePlay,
      next: mock(),
      prev: mock(),
      toggleShuffle: mock(),
      cycleRepeat: mock(),
      toggleMute: mock(),
      setVolume: mock(),
      setSpeed: mock(),
      setAudition: mock(),
      retry: mock(),
      clear: mock(),
      requestAnalysis,
    } as unknown as PlayerActions,
    setPolicy: () => {},
    restoreQueue: () => {},
    keepNow: () => {},
    bindMediaSession: () => () => {},
    destroy: () => {},
  };
}

const createComment = mock(async () => ({ id: 99 }) as never);

const backend = {
  list: async () => COMMENTS,
  create: createComment,
  update: async () => ({ id: 1 }) as never,
  remove: async () => ({ deleted: true }),
  viewerId: "user-1",
};

function Wrapper({
  children,
  duration = 180,
  current = null,
  isPlaying = true,
  routed = false,
  lavaField = true,
  compare = null,
}: {
  children: ReactNode;
  duration?: number;
  current?: MusicPlayerTrack | null;
  isPlaying?: boolean;
  routed?: boolean;
  lavaField?: boolean;
  compare?: PlayerSnapshot["compare"];
}) {
  return (
    <MotionProvider>
      <CopyTextProvider>
        <TooltipProvider>
          <PoliciesProvider
            policies={{
              ...DEFAULT_POLICIES,
              visuals: { ...DEFAULT_POLICIES.visuals, lavaField },
            }}
          >
            <PlayerStoreContext
              value={makeStore(duration, {
                current,
                isPlaying,
                routed,
                compare,
              })}
            >
              <CommentBackendProvider backend={backend}>
                {children}
              </CommentBackendProvider>
            </PlayerStoreContext>
          </PoliciesProvider>
        </TooltipProvider>
      </CopyTextProvider>
    </MotionProvider>
  );
}

const TRACK: MusicPlayerTrack & {
  trackAudio: NonNullable<MusicPlayerTrack["trackAudio"]>;
} = {
  ownerType: "track",
  ownerId: 10,
  projectId: 1,
  title: "Midnight",
  asset: { id: 50, name: "midnight.wav", assetPath: "/media/50" },
  trackAudio: { id: 77, version: 3, isPrimary: true, lufs: -14 },
};

const COMMENTS: CommentWithReplies[] = [
  {
    id: 1,
    targetType: "track_audio",
    targetId: 77,
    parentId: null,
    positionMs: 15_000,
    content: "Tighten the kick transient here",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    resolvedAt: null,
    resolvedBy: null,
    userId: "user-1",
    user: { id: "user-1", name: "Alex" },
    resolver: null,
    viewerCan: { amend: false, resolve: false },
    replies: [],
  } as unknown as CommentWithReplies,
];

beforeEach(() => {
  progressSeconds = 42.3;
  mockNowPlayingView = "comments";
  mockIsMobile = true;
  document.body.removeAttribute("data-keyboard");
  seek.mockClear();
  togglePlay.mockClear();
  createComment.mockClear();
});

afterEach(() => {
  document.body.removeAttribute("data-keyboard");
  cleanup();
  resetDrafts();
});

describe("NowPlaying during a comparison", () => {
  it("names both versions, and gives the loudness and the comments of the one that sounds", async () => {
    mockNowPlayingView = "player";
    const listed: number[] = [];
    const compare: NonNullable<PlayerSnapshot["compare"]> = {
      b: {
        ...TRACK,
        asset: { id: 40, name: "midnight-v2.wav", assetPath: "/media/40" },
        trackAudio: { id: 66, version: 2, isPrimary: false, lufs: -9.5 },
      },
      active: "b",
      matched: true,
      unmatched: false,
      phase: "ready",
      reason: null,
      retryable: false,
      diff: null,
    };
    render(
      <Wrapper current={TRACK} compare={compare}>
        <CommentBackendProvider
          backend={{
            ...backend,
            list: async (_type: string, id: number) => {
              listed.push(id);
              return [];
            },
          }}
        >
          <NowPlaying />
        </CommentBackendProvider>
      </Wrapper>
    );

    expect(
      screen.getByRole("button", { name: "Hear A, v3" }).textContent
    ).toContain("A v3");
    expect(
      screen
        .getByRole("button", { name: "Hear B, v2" })
        .getAttribute("aria-pressed")
    ).toBe("true");
    expect(
      screen.getByLabelText(/Integrated loudness .9\.5 LUFS/)
    ).toBeTruthy();
    await waitFor(() => expect(listed).toEqual([66]));
  });
});

describe("the player pane on a small screen", () => {
  it("scrolls on its own, and takes the cover's size from the room it has left", () => {
    mockNowPlayingView = "player";
    render(
      <Wrapper current={TRACK}>
        <NowPlaying />
      </Wrapper>
    );
    const slot = (name: string) =>
      document.querySelector(`[data-slot="${name}"]`)?.classList;
    expect(slot("now-playing-pane")?.contains("overflow-y-auto")).toBe(true);
    const cover = slot("now-playing-cover");
    expect(cover?.contains("@container-size")).toBe(true);
    // A height of its own is what ran it over the header and the seek bar.
    expect(cover?.contains("shrink-0")).toBe(false);
  });
});

describe("the loudness block on a touchscreen", () => {
  const matchMedia = window.matchMedia;
  afterEach(() => {
    window.matchMedia = matchMedia;
  });

  it("gives the measured level instead of live readouts that could never move", () => {
    mockNowPlayingView = "player";
    window.matchMedia = ((query: string) => ({
      matches: query === "(pointer: coarse)",
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia;

    const view = render(
      <Wrapper current={TRACK}>
        <NowPlaying />
      </Wrapper>
    );
    expect(screen.queryByText("Peak")).toBeNull();
    expect(screen.getByText(/^.14\.0$/)).toBeTruthy();

    view.rerender(
      <Wrapper current={TRACK} routed>
        <NowPlaying />
      </Wrapper>
    );
    expect(screen.getByText("Peak")).toBeTruthy();
  });
});

describe("showsRoutedNotice", () => {
  it("distinguishes Lab live from analysisOnTouch and stays silent on fine pointers or unrouted playback", () => {
    expect(showsRoutedNotice(false, true, false)).toBeNull();
    expect(showsRoutedNotice(true, false, true)).toBeNull();
    expect(showsRoutedNotice(true, false, false)).toBeNull();
    expect(showsRoutedNotice(true, true, true)).toBe("lab");
    expect(showsRoutedNotice(true, true, false)).toBe("analysis");
  });
});

describe("NowPlayingComments", () => {
  it("renders version comments, seeks on timestamp click, and takes the playback position as the composer opens", async () => {
    const reload = mock();
    render(
      <Wrapper current={TRACK}>
        <NowPlayingComments
          current={TRACK}
          thread={{
            comments: COMMENTS,
            status: "ready",
            loading: false,
            error: null,
            reload,
            commentMarks: [
              {
                id: 1,
                positionMs: 15_000,
                author: "Alex",
                excerpt: "Tighten",
                resolved: false,
                resolvedBy: undefined,
              },
            ],
            registerScrollTarget: () => {},
            scrollToComment: () => {},
          }}
        />
      </Wrapper>
    );

    expect(screen.getByText("v3")).toBeTruthy();
    expect(screen.getByText("Comments (1)")).toBeTruthy();
    expect(screen.getByText("Tighten the kick transient here")).toBeTruthy();

    // Tapping the comment's timecode stamp seeks directly to 15s.
    fireEvent.click(screen.getByRole("button", { name: "0:15" }));
    expect(seek).toHaveBeenCalledWith(15);

    // One row and no time until somebody writes.
    expect(screen.queryByRole("button", { name: /^At / })).toBeNull();
    progressSeconds = 65;
    const textarea = screen.getByPlaceholderText("Write a comment…");
    act(() => textarea.focus());
    progressSeconds = 70;
    expect(screen.getAllByRole("button", { name: /^At 1:05/ })).toHaveLength(1);

    fireEvent.change(textarea, { target: { value: "Lift the vocal 1 dB" } });
    fireEvent.click(screen.getByRole("button", { name: "Comment" }));
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(createComment).toHaveBeenCalledWith({
      targetType: "track_audio",
      targetId: 77,
      content: "Lift the vocal 1 dB",
      positionMs: 65_000,
    });
  });

  it("renders error banner with Retry and loading skeletons in NowPlayingComments", () => {
    const reload = mock();
    const { rerender } = render(
      <Wrapper>
        <NowPlayingComments
          current={TRACK}
          thread={{
            comments: [],
            status: "loading",
            loading: true,
            error: null,
            reload,
            commentMarks: [],
            registerScrollTarget: () => {},
            scrollToComment: () => {},
          }}
        />
      </Wrapper>
    );

    expect(
      screen.getByRole("status", { name: "Loading comments" })
    ).toBeTruthy();
    expect(screen.queryByText("No comments yet.")).toBeNull();

    rerender(
      <Wrapper>
        <NowPlayingComments
          current={TRACK}
          thread={{
            comments: [],
            status: "error",
            loading: false,
            error: { error: "Could not reach server" },
            reload,
            commentMarks: [],
            registerScrollTarget: () => {},
            scrollToComment: () => {},
          }}
        />
      </Wrapper>
    );

    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.getByText("Could not reach server")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe("Scrub comment marks", () => {
  it("renders subtle comment tick marks on size='full' and omits them on size='card'", () => {
    const marks = [
      { id: 1, positionMs: 36_000, resolved: false },
      { id: 2, positionMs: 144_000, resolved: true },
    ];
    const { container, rerender } = render(
      <Wrapper duration={180}>
        <Scrub size="full" marks={marks} />
      </Wrapper>
    );

    const ticks = container.querySelectorAll('[data-slot="scrub-mark"]');
    expect(ticks).toHaveLength(2);
    expect((ticks[0] as HTMLElement).style.left).toBe("20%");
    expect((ticks[0] as HTMLElement).hasAttribute("data-resolved")).toBe(false);
    expect((ticks[1] as HTMLElement).style.left).toBe("80%");
    expect((ticks[1] as HTMLElement).hasAttribute("data-resolved")).toBe(true);

    rerender(
      <Wrapper duration={180}>
        <Scrub size="card" marks={marks} />
      </Wrapper>
    );
    expect(container.querySelectorAll('[data-slot="scrub-mark"]')).toHaveLength(
      0
    );
    // Card scrub renders inline elapsed and remaining timecodes flanking the slider.
    expect(screen.getByText("0:42")).toBeTruthy();
    expect(screen.getByText("-2:17")).toBeTruthy();
  });
});

describe("KeyboardMiniBar", () => {
  it("renders play/pause, live tabular timecode, and Stamp without blurring active textarea", () => {
    const onStamp = mock();
    progressSeconds = 84;
    render(
      <Wrapper duration={228} isPlaying={true}>
        <textarea aria-label="Draft" />
        <KeyboardMiniBar bare={true} onStamp={onStamp} />
      </Wrapper>
    );

    const textarea = screen.getByLabelText("Draft");
    textarea.focus();
    expect(document.activeElement).toBe(textarea);

    expect(screen.getAllByText("1:24")).toHaveLength(2);
    expect(screen.getByText("3:48")).toBeTruthy();

    const pauseButton = screen.getByRole("button", { name: "Pause" });
    const pointerDownEvent = new MouseEvent("mousedown", {
      bubbles: true,
      cancelable: true,
    });
    expect(pauseButton.dispatchEvent(pointerDownEvent)).toBe(false);
    fireEvent.click(pauseButton);
    expect(togglePlay).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(textarea);

    const stampButton = screen.getByRole("button", { name: /Stamp 1:24/ });
    const stampMouseDown = new MouseEvent("mousedown", {
      bubbles: true,
      cancelable: true,
    });
    expect(stampButton.dispatchEvent(stampMouseDown)).toBe(false);
    fireEvent.click(stampButton);
    expect(onStamp).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(textarea);
  });
});

describe("NowPlaying keyboard mini-bar collapse", () => {
  it("collapses bottom chrome and sub-header on phone comments when body[data-keyboard] is active and restores cleanly on dismiss", async () => {
    progressSeconds = 84;
    render(
      <Wrapper current={TRACK} duration={228} isPlaying={true}>
        <NowPlaying />
      </Wrapper>
    );

    // Full chrome is visible before the soft keyboard opens.
    await waitFor(() =>
      expect(screen.getByText("Tighten the kick transient here")).toBeTruthy()
    );
    expect(screen.getByRole("slider", { name: "Seek" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Shuffle" })).toBeTruthy();
    expect(screen.getByText("Comments (1)")).toBeTruthy();
    expect(
      document.querySelector('[data-slot="now-playing-keyboard-mini-bar"]')
    ).toBeNull();

    // Type a draft into the composer and open the soft keyboard.
    const textarea = screen.getByPlaceholderText(
      "Write a comment…"
    ) as HTMLTextAreaElement;
    act(() => {
      textarea.focus();
    });
    fireEvent.change(textarea, {
      target: { value: "Vocal reverb tail feels slightly muddy" },
    });

    await act(async () => {
      document.body.setAttribute("data-keyboard", "");
    });

    // Bottom player chrome and comments sub-header collapse into KeyboardMiniBar.
    await waitFor(() =>
      expect(
        document.querySelector('[data-slot="now-playing-keyboard-mini-bar"]')
      ).not.toBeNull()
    );
    expect(screen.queryByRole("slider", { name: "Seek" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Shuffle" })).toBeNull();
    expect(screen.queryByText("Comments (1)")).toBeNull();

    // Tapping Pause in the mini-bar toggles playback without blurring the textarea.
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    expect(togglePlay).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(textarea);

    // Tapping Stamp in the mini-bar updates the composer's pinned timestamp without losing draft or focus.
    const miniBar = document.querySelector<HTMLElement>(
      '[data-slot="now-playing-keyboard-mini-bar"]'
    )!;
    progressSeconds = 95;
    fireEvent.click(within(miniBar).getByRole("button", { name: /Stamp / }));
    expect(screen.getByRole("button", { name: /^At 1:35/ })).toBeTruthy();
    expect(textarea.value).toBe("Vocal reverb tail feels slightly muddy");
    expect(document.activeElement).toBe(textarea);

    // Dismissing the soft keyboard restores full chrome without losing unsent draft text.
    await act(async () => {
      document.body.removeAttribute("data-keyboard");
    });

    await waitFor(() =>
      expect(screen.getByRole("slider", { name: "Seek" })).toBeTruthy()
    );
    expect(screen.getByRole("button", { name: "Shuffle" })).toBeTruthy();
    expect(screen.getByText("Comments (1)")).toBeTruthy();
    expect(
      document.querySelector('[data-slot="now-playing-keyboard-mini-bar"]')
    ).toBeNull();
    expect(textarea.value).toBe("Vocal reverb tail feels slightly muddy");
  });

  it("keeps full chrome unchanged on desktop/tablet viewports even when body[data-keyboard] is active", async () => {
    mockIsMobile = false;
    document.body.setAttribute("data-keyboard", "");

    render(
      <Wrapper current={TRACK} duration={228}>
        <NowPlaying />
      </Wrapper>
    );

    await waitFor(() =>
      expect(screen.getByRole("slider", { name: "Seek" })).toBeTruthy()
    );
    expect(screen.getByRole("button", { name: "Shuffle" })).toBeTruthy();
    expect(screen.getByText("Comments (1)")).toBeTruthy();
    expect(
      document.querySelector('[data-slot="now-playing-keyboard-mini-bar"]')
    ).toBeNull();
  });

  it("keeps full chrome unchanged on phone when active view is not comments", async () => {
    mockIsMobile = true;
    mockNowPlayingView = "player";
    document.body.setAttribute("data-keyboard", "");

    render(
      <Wrapper current={TRACK} duration={228}>
        <NowPlaying />
      </Wrapper>
    );

    await waitFor(() =>
      expect(screen.getByRole("slider", { name: "Seek" })).toBeTruthy()
    );
    expect(screen.getByRole("button", { name: "Shuffle" })).toBeTruthy();
    expect(
      document.querySelector('[data-slot="now-playing-keyboard-mini-bar"]')
    ).toBeNull();
  });

  it("preserves visible version text in the Versions trigger accessible name", async () => {
    mockIsMobile = false;
    mockNowPlayingView = "player";
    mockVersionSwitch = {
      audios: [
        { id: 1, version: 1, isPrimary: false },
        { id: 2, version: 2, isPrimary: true },
      ],
      select: mock(),
      available: true,
    };
    try {
      render(
        <Wrapper
          current={{
            ...TRACK,
            trackAudio: { id: 2, version: 2, isPrimary: true, lufs: -12 },
          }}
          duration={228}
        >
          <NowPlaying />
        </Wrapper>
      );

      const trigger = await screen.findByRole("button", {
        name: "v2 Versions",
      });
      expectLabelInName(trigger);
    } finally {
      mockVersionSwitch = { audios: null, select: mock(), available: false };
    }
  });
});

describe("NowPlaying Cover responsive sizing", () => {
  it("renders srcSet, sizes, and async decoding for stored /media/ cover paths", async () => {
    mockNowPlayingView = "player";
    render(
      <Wrapper
        current={{ ...TRACK, cover: "/media/images/cover.png" }}
        duration={228}
        lavaField={false}
      >
        <NowPlaying />
      </Wrapper>
    );

    const img = await waitFor(() => {
      const el = document.querySelector("img");
      expect(el).not.toBeNull();
      return el!;
    });

    expect(img.getAttribute("src")).toBe("/media/images/cover.png?w=1024");
    expect(img.getAttribute("srcset")).toBe(
      "/media/images/cover.png?w=256 256w, /media/images/cover.png?w=1024 1024w"
    );
    expect(img.getAttribute("sizes")).toBe("(max-width: 767px) 40dvh, 400px");
    expect(img.getAttribute("decoding")).toBe("async");
  });

  it("omits srcSet for external cover URLs", async () => {
    mockNowPlayingView = "player";
    render(
      <Wrapper
        current={{ ...TRACK, cover: "https://cdn.example.com/cover.jpg" }}
        duration={228}
        lavaField={false}
      >
        <NowPlaying />
      </Wrapper>
    );

    const img = await waitFor(() => {
      const el = document.querySelector("img");
      expect(el).not.toBeNull();
      return el!;
    });

    expect(img.getAttribute("src")).toBe("https://cdn.example.com/cover.jpg");
    expect(img.getAttribute("srcset")).toBeNull();
    expect(img.getAttribute("sizes")).toBeNull();
    expect(img.getAttribute("decoding")).toBe("async");
  });
});
