import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import type { CommentWithReplies } from "@workspace/api/api";
import { SectionFold } from "@workspace/ui/components/layout/empty-section";
import { MotionProvider } from "@workspace/ui/components/motion-provider";
import type {
  PlayerActions,
  PlayerSnapshot,
  PlayerStore,
} from "@/components/music-player/player-store";
import { PlayerStoreContext } from "@/components/music-player/player-hooks";
import { DEFAULT_POLICIES } from "@/lib/policies/policies";
import { PoliciesProvider } from "@/lib/policies/provider";
import type { CommentBackend } from "./comment-backend";

mock.module("@/actions/comments", () => ({
  createComment: mock(),
  deleteComment: mock(),
  getCommentsForTarget: mock(),
  reopenComment: mock(),
  resolveComment: mock(),
  updateComment: mock(),
}));
mock.module("sonner", () => ({ toast: { error: mock() } }));

function makePlayerStore(): PlayerStore {
  const snapshot = {
    current: { asset: { id: 50 } },
  } as unknown as PlayerSnapshot;
  return {
    subscribe: () => () => {},
    getSnapshot: () => snapshot,
    getServerSnapshot: () => snapshot,
    subscribeProgress: () => () => {},
    getProgress: () => 0,
    actions: { playAt: mock(), seek: mock() } as unknown as PlayerActions,
  } as unknown as PlayerStore;
}

const makeComment = (
  over: Partial<CommentWithReplies> & { id: number }
): CommentWithReplies =>
  ({
    content: `comment ${over.id}`,
    targetType: "track",
    targetId: 10,
    parentId: null,
    positionMs: null,
    createdAt: "2026-10-01T10:00:00.000Z",
    resolvedAt: null,
    resolvedBy: null,
    resolver: null,
    user: { id: "u1", name: "Ada" },
    viewerCan: { amend: false, resolve: true },
    replies: [],
    ...over,
  }) as unknown as CommentWithReplies;

const mixComment = makeComment({
  id: 1,
  targetType: "track_audio",
  targetId: 20,
  positionMs: 12000,
  content: "Kick is too hot",
  createdAt: "2026-10-01T09:00:00.000Z",
});

const generalComment = makeComment({
  id: 2,
  targetType: "track",
  targetId: 10,
  content: "Bridge feels strong",
  createdAt: "2026-10-01T11:00:00.000Z",
});

let mockMixComments: CommentWithReplies[] = [mixComment];
let mockMixLoading = false;
let mockMixError: { error: string } | null = null;
const reloadCommentsMock = mock();

mock.module("@/components/track-audio/TrackAudioContext", () => ({
  useTrackAudio: () => ({
    selected: {
      id: 20,
      version: 3,
      assetId: 50,
      isPrimary: true,
      lufs: -10,
      asset: { id: 50, name: "v3.wav", assetPath: "a/50.wav" },
    },
    comments: mockMixComments,
    commentsLoading: mockMixLoading,
    commentsError: mockMixError,
    reloadComments: reloadCommentsMock,
  }),
}));

const { CommentBackendProvider } = await import("./comment-backend");
const { TrackCommentsSection } = await import("./TrackCommentsSection");

const backend = {
  list: mock(),
  create: mock(),
  update: mock(),
  remove: mock(),
} as unknown as CommentBackend;

afterEach(() => {
  cleanup();
  mockMixComments = [mixComment];
  mockMixLoading = false;
  mockMixError = null;
  reloadCommentsMock.mockClear();
});

function renderUnified() {
  return render(
    <MotionProvider>
      <PoliciesProvider policies={DEFAULT_POLICIES}>
        <PlayerStoreContext value={makePlayerStore()}>
          <CommentBackendProvider backend={backend}>
            <SectionFold>
              <TrackCommentsSection
                trackId={10}
                trackTitle="Nightfall"
                artists={[]}
                generalComments={[generalComment]}
              />
            </SectionFold>
          </CommentBackendProvider>
        </PlayerStoreContext>
      </PoliciesProvider>
    </MotionProvider>
  );
}

describe("TrackCommentsSection", () => {
  it("unifies All, vN Mix notes, and General tabs in the track body", () => {
    renderUnified();

    expect(screen.getByRole("tab", { name: /All/ })).toBeTruthy();
    expect(screen.getByRole("tab", { name: /v3 Mix notes/ })).toBeTruthy();
    expect(screen.getByRole("tab", { name: /General/ })).toBeTruthy();

    // All tab renders both mix notes and general comments.
    expect(screen.getByText("Kick is too hot")).toBeTruthy();
    expect(screen.getByText("Bridge feels strong")).toBeTruthy();

    // Switching to v3 Mix notes isolates mix notes.
    fireEvent.click(screen.getByRole("tab", { name: /v3 Mix notes/ }));
    expect(screen.getByText("Kick is too hot")).toBeTruthy();
    expect(screen.queryByText("Bridge feels strong")).toBeNull();

    // Switching to General isolates general song comments.
    fireEvent.click(screen.getByRole("tab", { name: /General/ }));
    expect(screen.queryByText("Kick is too hot")).toBeNull();
    expect(screen.getByText("Bridge feels strong")).toBeTruthy();
  });

  it("keeps General comments visible in the All tab with an inline Retry banner when mix notes fail to load", () => {
    mockMixComments = [];
    mockMixError = { error: "Connection reset" };
    renderUnified();

    // All tab keeps general comments visible and renders inline recovery banner.
    expect(screen.getByText("Bridge feels strong")).toBeTruthy();
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.getByText("Failed to load v3 mix notes")).toBeTruthy();
    expect(screen.getByText("Connection reset")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(reloadCommentsMock).toHaveBeenCalledTimes(1);

    // Mix notes tab renders the error banner while keeping the composer visible.
    fireEvent.click(screen.getByRole("tab", { name: /v3 Mix notes/ }));
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.getByPlaceholderText("Write a comment…")).toBeTruthy();
  });

  it("renders loading skeletons in the Mix notes tab without flashing empty text", () => {
    mockMixComments = [];
    mockMixLoading = true;
    renderUnified();

    fireEvent.click(screen.getByRole("tab", { name: /v3 Mix notes/ }));
    expect(
      screen.getByRole("status", { name: "Loading comments" })
    ).toBeTruthy();
    expect(screen.queryByText("No comments yet.")).toBeNull();
  });
});
