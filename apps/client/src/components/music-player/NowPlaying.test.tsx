import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { CommentWithReplies } from "@workspace/api/api";
import type {
  PlayerActions,
  PlayerSnapshot,
  PlayerStore,
} from "@/components/music-player/player-store";
import type { MusicPlayerTrack } from "@/components/music-player/types";
import { DEFAULT_LAB } from "@/lib/dsp/lab-settings";
import { DEFAULT_POLICIES } from "@/lib/policies/policies";
import { PoliciesProvider } from "@/lib/policies/provider";
import { MotionProvider } from "@workspace/ui/components/motion-provider";
import { TooltipProvider } from "@workspace/ui/components/tooltip";
import type { ReactNode } from "react";

mock.module("server-only", () => ({}));

const { CommentBackendProvider } =
  await import("@/components/comments/comment-backend");
const { PlayerStoreContext, showsRoutedNotice } =
  await import("@/components/music-player/player-hooks");
const { NowPlayingComments } =
  await import("@/components/music-player/NowPlayingComments");
const { Scrub } = await import("@/components/music-player/Scrub");

const seek = mock();
let progressSeconds = 42.3;

function makeStore(duration = 180): PlayerStore {
  const snapshot: PlayerSnapshot = {
    current: null,
    upcoming: [],
    isPlaying: true,
    duration,
    loadError: null,
    prefs: { volume: 1, muted: false, repeat: "off", shuffle: false },
    volumeControllable: true,
    compare: null,
    analyser: null,
    routed: false,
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
    actions: { seek } as unknown as PlayerActions,
    setPolicy: () => {},
    restoreQueue: () => {},
    bindMediaSession: () => () => {},
    destroy: () => {},
  };
}

const createComment = mock(async () => ({ id: 99 }) as never);

const backend = {
  list: async () => [],
  create: createComment,
  update: async () => ({ id: 1 }) as never,
  remove: async () => ({ deleted: true }),
  viewerId: "user-1",
};

function Wrapper({
  children,
  duration = 180,
}: {
  children: ReactNode;
  duration?: number;
}) {
  return (
    <MotionProvider>
      <TooltipProvider>
        <PoliciesProvider policies={DEFAULT_POLICIES}>
          <PlayerStoreContext value={makeStore(duration)}>
            <CommentBackendProvider backend={backend}>
              {children}
            </CommentBackendProvider>
          </PlayerStoreContext>
        </PoliciesProvider>
      </TooltipProvider>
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
  seek.mockClear();
  createComment.mockClear();
});

afterEach(cleanup);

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
  it("renders version comments, seeks on timestamp click, and stamps current playback position in one tap", async () => {
    const reload = mock();
    render(
      <Wrapper>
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

    // One-tap "Stamp at 0:42" captures the current playhead and focuses the composer.
    progressSeconds = 65;
    fireEvent.click(screen.getByRole("button", { name: /Stamp at/ }));
    const textarea = screen.getByPlaceholderText("Write a comment…");
    expect(document.activeElement).toBe(textarea);
    expect(screen.getByText("At 1:05")).toBeTruthy();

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
