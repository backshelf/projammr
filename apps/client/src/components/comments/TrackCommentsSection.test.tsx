import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import type {
  CommentWithReplies,
  TrackAudioWithAsset,
} from "@workspace/api/api";
import { SectionFold } from "@workspace/ui/components/layout/empty-section";
import { MotionProvider } from "@workspace/ui/components/motion-provider";
import type {
  PlayerActions,
  PlayerSnapshot,
  PlayerStore,
} from "@/components/music-player/player-store";
import { CopyTextProvider } from "@/components/copy-text/CopyTextProvider";
import { PlayerStoreContext } from "@/components/music-player/player-hooks";
import { DEFAULT_POLICIES } from "@/lib/policies/policies";
import { PoliciesProvider } from "@/lib/policies/provider";
import type { CommentBackend } from "./comment-backend";

mock.module("@/actions/comments", () => ({
  createComment: mock(),
  deleteComment: mock(),
  getCommentsForTarget: mock(async () => []),
  reopenComment: mock(),
  resolveComment: mock(),
  updateComment: mock(),
}));
mock.module("sonner", () => ({ toast: { error: mock() } }));

const playAt = mock();
const seek = mock();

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
    actions: { playAt, seek } as unknown as PlayerActions,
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

const olderComment = makeComment({
  id: 3,
  targetType: "track_audio",
  targetId: 19,
  positionMs: 40_000,
  content: "Clicks at the drop",
  createdAt: "2026-09-20T09:00:00.000Z",
});

const audio = (id: number, version: number, assetId: number) =>
  ({
    id,
    version,
    assetId,
    isPrimary: false,
    lufs: -10,
    durationMs: 200_000,
    asset: { id: assetId, name: `v${version}.wav`, assetPath: "a.wav" },
  }) as unknown as TrackAudioWithAsset;
const V3 = audio(20, 3, 50);
const V2 = audio(19, 2, 49);

const setSelectedAudioId = mock();
let mockMixComments: CommentWithReplies[] = [mixComment];
let mockMixLoading = false;
let mockMixError: { error: string } | null = null;
const reloadCommentsMock = mock();

mock.module("@/components/track-audio/TrackAudioContext", () => ({
  useTrackAudio: () => ({
    audios: [V3, V2],
    selected: V3,
    setSelectedAudioId,
    linkedCommentId: null,
    comments: mockMixComments,
    commentsLoading: mockMixLoading,
    commentsError: mockMixError,
    reloadComments: reloadCommentsMock,
  }),
}));

const { CommentBackendProvider } = await import("./comment-backend");
const { resetDrafts, writeDraft } = await import("./comment-drafts");
const { TrackCommentsSection } = await import("./TrackCommentsSection");

const create = mock(async () => ({ id: 90 }));
const backend = {
  list: mock(async () => []),
  create,
  update: mock(),
  remove: mock(),
} as unknown as CommentBackend;

afterEach(() => {
  cleanup();
  resetDrafts();
  for (const spy of [playAt, seek, setSelectedAudioId, create]) spy.mockClear();
  mockMixComments = [mixComment];
  mockMixLoading = false;
  mockMixError = null;
  reloadCommentsMock.mockClear();
});

function renderUnified(trackComments = [generalComment, mixComment]) {
  return render(
    <MotionProvider>
      <CopyTextProvider>
        <PoliciesProvider policies={DEFAULT_POLICIES}>
          <PlayerStoreContext value={makePlayerStore()}>
            <CommentBackendProvider backend={backend}>
              <SectionFold>
                <TrackCommentsSection
                  trackId={10}
                  trackTitle="Nightfall"
                  artists={[]}
                  trackComments={trackComments}
                />
              </SectionFold>
            </CommentBackendProvider>
          </PlayerStoreContext>
        </PoliciesProvider>
      </CopyTextProvider>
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

  it("shows every version's comments on All, saying which each is on, and plays the version a time is in", () => {
    renderUnified([generalComment, mixComment, olderComment]);

    expect(screen.getByRole("tab", { name: "All 3" })).toBeTruthy();
    const thread = (text: string) =>
      screen.getByText(text).closest("div.flex") as HTMLElement;
    expect(within(thread("Clicks at the drop")).getByText("v2")).toBeTruthy();
    expect(within(thread("Kick is too hot")).getByText("v3")).toBeTruthy();
    expect(
      within(thread("Bridge feels strong")).getByText("Song")
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /0:12/ }));
    expect(seek).toHaveBeenCalledWith(12);
    expect(setSelectedAudioId).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /0:40/ }));
    expect(setSelectedAudioId).toHaveBeenCalledWith(19);
    expect(playAt).toHaveBeenCalledWith(
      expect.objectContaining({ asset: expect.objectContaining({ id: 49 }) }),
      40
    );
  });

  it("keeps what was already half written where the words go", () => {
    renderUnified();
    const backendOf = backend as unknown as CommentBackend;
    const song = { targetType: "track", targetId: 10 };
    act(() => writeDraft(backendOf, song, { content: "Verse drags" }));
    const field = screen.getByPlaceholderText("Write a comment…");
    fireEvent.change(field, { target: { value: "Louder" } });
    fireEvent.click(screen.getByRole("button", { name: "On the song" }));
    expect((field as HTMLTextAreaElement).value).toBe("Verse drags\nLouder");
  });

  it("posts from All to the version shown, or to the song when told, carrying the words over", async () => {
    renderUnified();
    const field = screen.getByPlaceholderText("Write a comment…");
    const post = () =>
      act(async () => {
        fireEvent.keyDown(field, { key: "Enter", ctrlKey: true });
      });
    act(() => field.focus());
    fireEvent.change(field, { target: { value: "Louder" } });

    expect(
      screen.getByRole("button", { name: "On v3" }).getAttribute("aria-pressed")
    ).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "On the song" }));
    expect((field as HTMLTextAreaElement).value).toBe("Louder");
    expect(screen.queryByRole("button", { name: /^At / })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "On v3" }));
    expect(screen.getByRole("button", { name: /^At 0:00/ })).toBeTruthy();
    await post();
    expect(create).toHaveBeenCalledWith({
      targetType: "track_audio",
      targetId: 20,
      content: "Louder",
      positionMs: 0,
    });
  });
});
