import { ENTITY_COMMANDS } from "@/components/commands/entity";
import { EntitySurfaceProvider } from "@/components/commands/entity-surface";
import type { CommentBackend } from "@/components/comments/comment-backend";
import { CopyTextProvider } from "@/components/copy-text/CopyTextProvider";
import { DEFAULT_POLICIES } from "@/lib/policies/policies";
import { PoliciesProvider } from "@/lib/policies/provider";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import type {
  ActionError,
  CommentWithReplies,
  TrackAudioWithAsset,
} from "@workspace/api/api";
import { MotionProvider } from "@workspace/ui/components/motion-provider";
import { audioCommentStore } from "@/components/comments/comment-store";

mock.module("@/actions/comments", () => ({
  createComment: mock(),
  deleteComment: mock(),
  getCommentsForTarget: mock(),
  reopenComment: mock(),
  resolveComment: mock(),
  updateComment: mock(),
}));
mock.module("sonner", () => ({ toast: { error: mock() } }));

let currentAssetId = 9;
mock.module("@/components/music-player/player-hooks", () => ({
  useCurrentAssetId: () => currentAssetId,
  useHeardTrack: () =>
    currentAssetId === null ? null : { asset: { id: currentAssetId } },
  useHeardOffset: () => 0,
  useCompare: () => null,
  useMusicPlayerStore: () => ({
    getProgress: () => 0,
    subscribeProgress: () => () => {},
  }),
  usePlayerActions: () => ({ seek: mock() }),
  useProgressFrames: () => {},
  writeText: () => {},
  useCurrentTrack: () => null,
  useDuration: () => 0,
}));

const { CommentBackendProvider } =
  await import("@/components/comments/comment-backend");
const { resetDrafts } = await import("@/components/comments/comment-drafts");
const { CommandRegistry } = await import("@/components/commands/provider");
const { TrackAudioProvider, useTrackAudio } =
  await import("./TrackAudioContext");
const { AudioCommentPanel, KEEPS_COMMENTS_OPEN } =
  await import("./AudioCommentPanel");

const version = (over: Partial<TrackAudioWithAsset>) =>
  ({
    id: 5,
    assetId: 9,
    version: 1,
    durationMs: 200_000,
    asset: { id: 9, projectId: 3, name: "v1.wav", assetPath: "v1.wav" },
    ...over,
  }) as unknown as TrackAudioWithAsset;

const V1 = version({});
const V2 = version({ id: 6, assetId: 10, version: 2, openComments: 3 });

const onOther = (over: Partial<CommentWithReplies> = {}) =>
  ({
    id: 11,
    content: "Snare hits late",
    targetType: "track_audio",
    targetId: 5,
    projectId: 3,
    positionMs: 112_000,
    createdAt: "2026-09-02T00:00:00Z",
    updatedAt: "2026-09-02T00:00:00Z",
    resolvedAt: null,
    resolver: null,
    user: { id: "u1", name: "Alex", image: null },
    viewerCan: { amend: false, resolve: false },
    replies: [],
    ...over,
  }) as unknown as CommentWithReplies;

const NO_THREADS = async (): Promise<CommentWithReplies[] | ActionError> => [];
let list =
  mock<(type: string, id: number) => ReturnType<typeof NO_THREADS>>(NO_THREADS);

const originalWidth = window.innerWidth;
function setViewportWidth(width: number) {
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    writable: true,
    value: width,
  });
}

afterEach(() => {
  cleanup();
  resetDrafts();
  audioCommentStore.reset();
  currentAssetId = 9;
  list =
    mock<(type: string, id: number) => ReturnType<typeof NO_THREADS>>(
      NO_THREADS
    );
  setViewportWidth(originalWidth);
});

const backend = {
  scopeKey: "test",
  list: (_type: string, id: number) => list(_type, id),
  create: mock(),
  update: mock(),
  remove: mock(),
} as unknown as CommentBackend;

/** The panel as the track page has it: the waveform beside it, both versions known. */
function Page({ onSeek }: { onSeek?: (positionMs: number) => void }) {
  const { setSelectedAudioId } = useTrackAudio();
  return (
    <>
      <div {...KEEPS_COMMENTS_OPEN}>
        <button type="button">The waveform</button>
      </div>
      <button type="button">Elsewhere</button>
      <AudioCommentPanel
        trackId={1}
        onSeek={onSeek}
        onSelectVersion={setSelectedAudioId}
      />
    </>
  );
}

function renderPage({
  withProvider = true,
  audios = [V1],
  onSeek,
}: {
  withProvider?: boolean;
  audios?: TrackAudioWithAsset[];
  onSeek?: (positionMs: number) => void;
} = {}) {
  const panel = (
    <MotionProvider>
      <CopyTextProvider>
        <PoliciesProvider policies={DEFAULT_POLICIES}>
          <CommentBackendProvider backend={backend}>
            <TrackAudioProvider
              audios={audios}
              primaryAudio={audios[0] ?? null}
            >
              <Page onSeek={onSeek} />
            </TrackAudioProvider>
          </CommentBackendProvider>
        </PoliciesProvider>
      </CopyTextProvider>
    </MotionProvider>
  );
  render(
    <CommandRegistry
      commands={ENTITY_COMMANDS}
      context={{ router: { push: mock() } } as never}
    >
      {withProvider ? (
        <EntitySurfaceProvider previousHref={null} nextHref={null}>
          {panel}
        </EntitySurfaceProvider>
      ) : (
        panel
      )}
    </CommandRegistry>
  );
}

const pill = (name: RegExp | string = /comment.* on v1/i) =>
  screen.findByRole("button", { name });
const openPanel = async (name?: RegExp | string) => {
  fireEvent.click(await pill(name));
  return screen.findByRole("dialog");
};

function pressC() {
  act(() => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "c" }));
  });
}

const composer = () => screen.queryByPlaceholderText("Write a comment…");

describe("the open popover", () => {
  it("opens as a named dialog on desktop and a bottom sheet on mobile", async () => {
    setViewportWidth(1024);
    renderPage();
    await openPanel();
    expect(
      await screen.findByRole("dialog", { name: "Comments on v1" })
    ).toBeTruthy();

    cleanup();
    setViewportWidth(390);
    renderPage();
    const dialog = await openPanel("Comments on v1");
    expect(dialog.getAttribute("data-side")).toBe("bottom");
  });

  it("opens to be read: the heading has the focus and no time is taken", async () => {
    setViewportWidth(390);
    renderPage();
    const dialog = await openPanel("Comments on v1");

    await waitFor(() =>
      expect(dialog.contains(document.activeElement)).toBe(true)
    );
    expect(document.activeElement?.tagName).not.toBe("TEXTAREA");
    expect(screen.queryByRole("button", { name: /^At / })).toBeNull();
  });

  it("puts the threads above the composer on a phone and below it elsewhere", async () => {
    list = mock(async () => [onOther()]);
    const commentFirst = async () => {
      await openPanel(/1 comment/i);
      const thread = await screen.findByText("Snare hits late");
      return Boolean(
        thread.compareDocumentPosition(composer()!) &
        Node.DOCUMENT_POSITION_FOLLOWING
      );
    };
    setViewportWidth(390);
    renderPage();
    expect(await commentFirst()).toBe(true);

    cleanup();
    setViewportWidth(1024);
    renderPage();
    expect(await commentFirst()).toBe(false);
  });

  it("shows clickable timecode stamps when the version is not loaded if onSeek is supplied", async () => {
    currentAssetId = 999;
    list = mock(async () => [onOther()]);
    const onSeek = mock();
    renderPage({ onSeek });

    await openPanel(/1 comment on v1/i);
    fireEvent.click(await screen.findByRole("button", { name: /1:52/ }));
    expect(onSeek.mock.calls[0]![0]).toBe(112_000);
  });

  it("says how many comments are new, in the words the pill shows", async () => {
    list = mock(async () => [
      onOther({
        unread: true,
        replies: [onOther({ id: 12, parentId: 11, unread: true })],
      }),
    ]);
    renderPage();
    const shown = (await pill("1 comment 2 new on v1")).textContent;
    expect(shown).toBe("1 comment 2 new");
  });

  it("leads to the comments open on another version", async () => {
    renderPage({ audios: [V1, V2] });
    await openPanel();
    fireEvent.click(await screen.findByRole("button", { name: "3 on v2" }));
    expect(
      await screen.findByRole("dialog", { name: "Comments on v2" })
    ).toBeTruthy();
  });
});

describe("a half-written comment", () => {
  it("is not interrupted by a press on the waveform, and outlives one that closes the panel", async () => {
    setViewportWidth(1024);
    renderPage();
    await openPanel();
    fireEvent.change(composer()!, { target: { value: "Half a tho" } });

    const press = (name: string) => {
      const target = screen.getByText(name);
      fireEvent.pointerDown(target);
      fireEvent.mouseDown(target);
      fireEvent.pointerUp(target);
      fireEvent.mouseUp(target);
      fireEvent.click(target);
    };
    press("The waveform");
    await act(async () => {});
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect((composer() as HTMLTextAreaElement).value).toBe("Half a tho");

    press("Elsewhere");
    await waitFor(() => expect(composer()).toBeNull());
    await openPanel();
    expect((composer() as HTMLTextAreaElement).value).toBe("Half a tho");
  });

  it("is pointed to from another version's panel", async () => {
    renderPage({ audios: [V1, V2] });
    await openPanel();
    fireEvent.change(composer()!, { target: { value: "About v1" } });
    fireEvent.click(await screen.findByRole("button", { name: "3 on v2" }));
    expect((composer() as HTMLTextAreaElement).value).toBe("");

    fireEvent.click(
      await screen.findByRole("button", { name: "your comment on v1" })
    );
    expect((composer() as HTMLTextAreaElement).value).toBe("About v1");
  });
});

describe("the comment key", () => {
  it("opens the closed popover with the composer focused", async () => {
    renderPage();
    expect(composer()).toBeNull();

    pressC();

    const input = await screen.findByPlaceholderText("Write a comment…");
    await waitFor(() => expect(document.activeElement).toBe(input));
  });

  it("focuses the composer when the popover is already open", async () => {
    renderPage();
    await openPanel();
    const input = await screen.findByPlaceholderText("Write a comment…");
    act(() => (document.activeElement as HTMLElement | null)?.blur());
    expect(document.activeElement).not.toBe(input);

    pressC();

    expect(document.activeElement).toBe(input);
  });

  it("is a no-op without a selected audio version or entity provider", () => {
    renderPage({ audios: [] });
    pressC();
    expect(composer()).toBeNull();
    expect(screen.queryByRole("button", { name: /comment/i })).toBeNull();

    cleanup();
    renderPage({ withProvider: false });
    pressC();
    expect(composer()).toBeNull();
  });
});

describe("loading and error states", () => {
  it("renders loading skeletons inside the open panel without flashing empty copy", async () => {
    list = mock(() => new Promise(() => {}));
    renderPage();
    await openPanel("Comments on v1");
    expect(
      await screen.findByRole("status", { name: "Loading comments" })
    ).toBeTruthy();
    expect(screen.queryByText("No comments yet.")).toBeNull();
  });

  it("renders an error banner with Retry while keeping the composer visible", async () => {
    list = mock(async () => ({ error: "Upstream timeout" }));
    renderPage();
    await openPanel("Comments on v1");
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByText("Failed to load v1 mix notes")).toBeTruthy();
    expect(screen.getByText("Upstream timeout")).toBeTruthy();
    expect(composer()).toBeTruthy();

    const before = list.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(list.mock.calls.length).toBe(before + 1);
  });
});
