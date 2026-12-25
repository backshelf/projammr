import { afterEach, describe, expect, it, mock } from "bun:test";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import type { ComponentProps, PropsWithChildren } from "react";
import type { Sharelink } from "@workspace/api/api";
import type { ShareEntry } from "@/components/share/share-playables";
import type { ShareRoom } from "@/components/share/ShareRoom";

const seek = mock();
const reload = mock();

const updateUser = mock(async () => ({ error: null }));
const refresh = mock();

const currentAssetIdStub = () => null;
const playerActionsStub = () => ({});
const commentThreadStub = () => ({});

mock.module("server-only", () => ({}));
const navigation = await import("next/navigation");
mock.module("next/navigation", () => ({
  ...navigation,
  useRouter: () => ({ refresh }),
}));
mock.module("@workspace/api/lib/auth-client", () => ({
  authClient: { updateUser },
}));
mock.module("@/components/music-player/player-hooks", () => ({
  useCurrentAssetId: currentAssetIdStub,
  usePlayerActions: playerActionsStub,
  // The compose scope's push (`commands/provider.tsx`) imports these at
  // module load; unused here, but the named import fails without them.
  useCurrentTrack: () => null,
  useDuration: () => 0,
  useMusicPlayerStore: () => ({}),
}));
mock.module("@/components/art/ArtProvider", () => ({
  ArtProvider: ({ children }: PropsWithChildren) => <div>{children}</div>,
}));
mock.module("@/components/share/ShareSignIn", () => ({
  ShareSignIn: () => <div data-testid={"sign-in"} />,
}));
mock.module("@/components/track-audio/AudioCommentSection", () => ({
  useCommentThread: commentThreadStub,
  AudioCommentSection: ({
    trackAudioId,
    assetId,
  }: {
    trackAudioId: number;
    assetId: number;
  }) => (
    <div
      data-testid={"compose-section"}
      data-track-audio-id={trackAudioId}
      data-asset-id={assetId}
    />
  ),
}));

const { ShareComments } = await import("./ShareComments");
const { ShareRoomContext } = await import("./ShareRoom");

const PUBLIC_LINE =
  "Anyone with this link and the project's members can see comments.";
const PRIVATE_LINE =
  "Comments here are private: you see your own, and the project's members see all of them.";
const SIGN_IN_LEAD = "Add your name to leave a comment.";

const entry = {
  title: "First",
  trackAudioId: 7,
  assetId: 107,
} as unknown as ShareEntry;

const renderComments = (
  over: Partial<ShareRoom> = {},
  sharelink: Partial<Sharelink> = {},
  commenter: ComponentProps<typeof ShareComments>["commenter"] = null
) => {
  const room = {
    token: "tok",
    sharelink: { isCommentsPrivate: false, ...sharelink } as Sharelink,
    viewerId: null,
    entries: [entry],
    index: 0,
    entry,
    loaded: false,
    artwork: null,
    seek,
    thread: {
      comments: [],
      status: "ready",
      loading: false,
      error: null,
      reload,
      registerScrollTarget: mock(),
    },
    ...over,
  } as unknown as ShareRoom;
  return render(
    <ShareRoomContext value={room}>
      <ShareComments commenter={commenter} />
    </ShareRoomContext>
  );
};

afterEach(cleanup);

describe("ShareComments", () => {
  it("states public vs private comment visibility accurately", () => {
    const { unmount } = renderComments();
    expect(screen.getByText(PUBLIC_LINE)).toBeTruthy();
    expect(screen.queryByText(PRIVATE_LINE)).toBeNull();
    unmount();

    renderComments({}, { isCommentsPrivate: true });
    expect(screen.getByText(PRIVATE_LINE)).toBeTruthy();
    expect(screen.queryByText(PUBLIC_LINE)).toBeNull();
  });

  it("gates commenting behind the guest sign-in card when signed out", () => {
    renderComments({ viewerId: null });

    expect(screen.getByText(SIGN_IN_LEAD)).toBeTruthy();
    expect(screen.getByTestId("sign-in")).toBeTruthy();
    expect(screen.queryByTestId("compose-section")).toBeNull();
  });

  it("gives a reader with a session the compose section on the current entry", () => {
    renderComments({ viewerId: "user-1" });

    const section = screen.getByTestId("compose-section");
    expect(section.getAttribute("data-track-audio-id")).toBe("7");
    expect(section.getAttribute("data-asset-id")).toBe("107");
    expect(screen.queryByText(SIGN_IN_LEAD)).toBeNull();
    expect(screen.queryByTestId("sign-in")).toBeNull();
  });

  it("tells a guest the name they comment under and lets them change it", async () => {
    renderComments({ viewerId: "g" }, {}, { name: "Gus Gest", isGuest: true });
    expect(screen.getByText("Gus Gest")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Not you?" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Change name" }));
    const input = screen.getByRole("textbox", { name: "Your name" });
    fireEvent.change(input, { target: { value: " Gus Guest " } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save name" }));
    });
    expect(updateUser).toHaveBeenCalledWith({ name: "Gus Guest" });
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("textbox", { name: "Your name" })).toBeNull();
  });

  it("names an account's commenter and offers no change", () => {
    renderComments({ viewerId: "u" }, {}, { name: "Olive", isGuest: false });
    expect(screen.getByText("Olive")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Change name" })).toBeNull();
    expect(screen.getByText(/made in the app aren't shown here/)).toBeTruthy();
  });

  it("draws nothing when the share has no audio to comment on", () => {
    const { container } = renderComments({ entry: undefined, entries: [] });

    expect(container.textContent).toBe("");
  });

  it("renders loading skeletons and error Retry controls on read-only share threads", () => {
    reload.mockClear();
    const { unmount } = renderComments({
      viewerId: null,
      thread: {
        comments: [],
        status: "loading",
        loading: true,
        error: null,
        reload,
        registerScrollTarget: mock(),
      } as unknown as ShareRoom["thread"],
    });

    expect(
      screen.getByRole("status", { name: "Loading comments" })
    ).toBeTruthy();
    expect(screen.queryByText("No comments yet.")).toBeNull();
    unmount();

    renderComments({
      viewerId: null,
      thread: {
        comments: [],
        status: "error",
        loading: false,
        error: { error: "Share link unavailable" },
        reload,
        registerScrollTarget: mock(),
      } as unknown as ShareRoom["thread"],
    });

    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.getByText("Share link unavailable")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
