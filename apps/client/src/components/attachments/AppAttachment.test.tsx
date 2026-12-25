import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { ProjectProvider } from "@/hooks/use-project-role";
import { DEFAULT_POLICIES } from "@/lib/policies/policies";
import { PoliciesProvider } from "@/lib/policies/provider";
import type { AssetAttachment, AttachedAsset } from "@workspace/api/api";
import { MotionProvider } from "@workspace/ui/components/motion-provider";
import { afterEach, describe, expect, it, mock } from "bun:test";

const toastSuccess = mock();
const toastError = mock();
mock.module("sonner", () => ({
  toast: { success: toastSuccess, error: toastError },
}));
mock.module("next/image", () => ({
  default: ({
    src,
    alt,
    ...rest
  }: {
    src: string;
    alt: string;
    [key: string]: unknown;
  }) => (
    // eslint-disable-next-line @next/next/no-img-element -- test double for next/image
    <img src={src} alt={alt} {...rest} />
  ),
}));

const playerActions = { playNow: mock(), playNext: mock(), enqueue: mock() };
const playerActionsStub = () => playerActions;
mock.module("@/components/music-player/player-hooks", () => ({
  usePlayerActions: playerActionsStub,
}));

// Never settles, so a test can look at the tile mid-delete.
const deleteAsset = mock(() => new Promise(() => {}));
const detachAssetFrom = mock<
  () => Promise<{ ok: true } | { error: string; status: number }>
>(async () => ({ ok: true }));
const attachAssetTo = mock(async () => ({ id: 42 }));
mock.module("@/actions/assets", () => ({
  attachAssetTo,
  deleteAsset,
  detachAssetFrom,
}));

const getAssetUses = mock<
  () => Promise<AssetAttachment[] | { error: string; status: number }>
>(async () => []);
mock.module("@/lib/asset-queries", () => ({ getAssetUses }));

let resolveLink: (value: unknown) => void = () => {};
const linkTrackAudios = mock(
  () =>
    new Promise((resolve) => {
      resolveLink = resolve;
    })
);
mock.module("@/actions/track-audios", () => ({ linkTrackAudios }));

const { AppAttachment } = await import("./AppAttachment");

const webUpload: AttachedAsset = {
  id: 42,
  createdAt: "2026-03-01T10:00:00.000Z",
  updatedAt: "2026-03-01T10:00:00.000Z",
  name: "take.wav",
  type: "audio/wav",
  size: 2048,
  assetPath: "./static/assets/take.wav",
  createdByUser: "u1",
  projectId: 1,
  localFilepath: null,
  localFileCreatedAt: null,
  localFileUpdatedAt: null,
  localFileMachineName: null,
  fingerprint: null,
  uploadedBy: { id: "u1", name: "Mira", image: null },
};

const localFile: AttachedAsset = {
  ...webUpload,
  name: "bounce.wav",
  localFilepath: "/Music/Bounces/bounce.wav",
  localFileCreatedAt: "2026-02-20T09:00:00.000Z",
  localFileUpdatedAt: "2026-02-21T09:00:00.000Z",
  localFileMachineName: "Studio Mac",
  fingerprint: `1024:${"ab".repeat(20)}`,
};

afterEach(() => {
  cleanup();
  for (const fn of [
    toastSuccess,
    toastError,
    deleteAsset,
    detachAssetFrom,
    attachAssetTo,
    getAssetUses,
    linkTrackAudios,
  ])
    fn.mockClear();
});

// Motion's features are what let an overlay's exit finish and unmount it.
const renderTile = (
  asset: AttachedAsset,
  role: "editor" | "viewer" = "editor"
) =>
  render(<AppAttachment asset={asset} attachTo="track" parentId={7} />, {
    wrapper: ({ children }) => (
      <ProjectProvider project={{ id: 1, name: "Demo", role }}>
        <MotionProvider>{children}</MotionProvider>
      </ProjectProvider>
    ),
  });

async function openMenu() {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: /^Options for/ }));
  });
}

async function chooseMenuItem(name: string | RegExp) {
  await openMenu();
  await act(async () => {
    fireEvent.click(await screen.findByRole("menuitem", { name }));
  });
}

describe("AppAttachment", () => {
  it("opens the details popover once the menu has closed", async () => {
    renderTile(localFile);

    await chooseMenuItem("Details");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Copy path" })).toBeDefined()
    );
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("asks before deleting, keeps the file on cancel, and disables the menu while deleting", async () => {
    renderTile(webUpload);

    await chooseMenuItem("Delete");
    const cancelDialog = await screen.findByRole("alertdialog");
    expect(within(cancelDialog).getByText("Delete take.wav?")).toBeDefined();
    await act(async () => {
      fireEvent.click(
        within(cancelDialog).getByRole("button", { name: "Cancel" })
      );
    });
    expect(deleteAsset).not.toHaveBeenCalled();

    await chooseMenuItem("Delete");
    const confirm = await screen.findByRole("alertdialog");
    await act(async () => {
      fireEvent.click(
        within(confirm).getByRole("button", { name: "Delete file" })
      );
    });
    expect(deleteAsset).toHaveBeenCalledWith(42);
    expect(
      screen
        .getByRole("button", { name: "Options for take.wav", hidden: true })
        .hasAttribute("disabled")
    ).toBe(true);
  });

  it("names what else the file is on before deleting it, leaving out where it is", async () => {
    getAssetUses.mockResolvedValueOnce([
      { kind: "track", id: 7, title: "Here" },
      { kind: "track", id: 8, title: "Verse" },
      { kind: "session", id: 7, title: "Demo" },
    ]);
    renderTile(webUpload);
    await chooseMenuItem("Delete");
    const confirm = await screen.findByRole("alertdialog");
    expect(getAssetUses).toHaveBeenCalledWith(42);
    expect(confirm.textContent).toContain(
      "The file also comes off “Verse” (track) and “Demo” (set)."
    );
    expect(confirm.textContent).not.toContain("Here");
  });

  it("still warns when what else the file is on cannot be read", async () => {
    getAssetUses.mockResolvedValueOnce({ error: "Offline", status: 500 });
    renderTile(webUpload);
    await chooseMenuItem("Delete");
    const confirm = await screen.findByRole("alertdialog");
    expect(confirm.textContent).toContain(
      "The file comes off everything it is attached to."
    );
  });

  it("removes the file from this track only, and puts it back with Undo", async () => {
    renderTile(webUpload);
    await chooseMenuItem("Remove from track");
    expect(detachAssetFrom).toHaveBeenCalledWith(42, "track", 7);
    expect(deleteAsset).not.toHaveBeenCalled();

    const [message, options] = toastSuccess.mock.lastCall!;
    expect(message).toBe("Removed take.wav from the track");
    await act(async () => options.action.onClick());
    expect(attachAssetTo).toHaveBeenCalledWith(42, "track", 7);
  });

  it("says why a removal failed and leaves the tile usable", async () => {
    detachAssetFrom.mockResolvedValueOnce({ error: "Nope", status: 403 });
    const { container } = renderTile(webUpload);
    await chooseMenuItem("Remove from track");
    expect(toastError).toHaveBeenCalledWith("Nope");
    expect(container.querySelector('[data-state="processing"]')).toBeNull();
  });

  it("deletes at once, unasked, when attachment confirms are off", async () => {
    render(<AppAttachment asset={webUpload} attachTo="track" parentId={7} />, {
      wrapper: ({ children }) => (
        <PoliciesProvider
          policies={{
            ...DEFAULT_POLICIES,
            feedback: {
              ...DEFAULT_POLICIES.feedback,
              confirmDeletes: {
                ...DEFAULT_POLICIES.feedback.confirmDeletes,
                attachment: false,
              },
            },
          }}
        >
          <ProjectProvider project={{ id: 1, name: "Demo", role: "editor" }}>
            <MotionProvider>{children}</MotionProvider>
          </ProjectProvider>
        </PoliciesProvider>
      ),
    });

    await chooseMenuItem("Delete");

    expect(deleteAsset).toHaveBeenCalledWith(42);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("leaves processing once the file is added as a version, naming the number it got", async () => {
    const { container } = renderTile(webUpload);

    await chooseMenuItem("Add as version");
    expect(linkTrackAudios).toHaveBeenCalledWith(7, [42]);
    expect(container.querySelector('[data-state="processing"]')).not.toBeNull();

    await act(async () =>
      resolveLink({ audios: [{ assetId: 42, version: 3 }], analysisJobIds: [] })
    );
    expect(toastSuccess).toHaveBeenCalledWith("Added as v3");
    expect(container.querySelector('[data-state="processing"]')).toBeNull();
  });

  it("says which version a file already is, instead of offering to add it again", async () => {
    render(
      <AppAttachment
        asset={webUpload}
        attachTo="session"
        parentId={7}
        trackId={3}
        version={4}
      />,
      {
        wrapper: ({ children }) => (
          <ProjectProvider project={{ id: 1, name: "Demo", role: "editor" }}>
            <MotionProvider>{children}</MotionProvider>
          </ProjectProvider>
        ),
      }
    );
    expect(screen.getByText("v4")).toBeDefined();

    await openMenu();
    expect(
      screen.queryByRole("menuitem", { name: "Add as version" })
    ).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
    });
    const confirm = await screen.findByRole("alertdialog");
    expect(within(confirm).getByText(/This is v4 of the track/)).toBeDefined();
  });

  it("hides Delete, Remove and Add as version for read-only viewers while keeping read/play actions", async () => {
    renderTile(webUpload, "viewer");

    await openMenu();
    expect(screen.getByRole("menuitem", { name: "Download" })).toBeDefined();
    expect(screen.getByRole("menuitem", { name: "Details" })).toBeDefined();
    expect(screen.getByRole("menuitem", { name: "Play" })).toBeDefined();
    expect(screen.queryByRole("menuitem", { name: "Delete" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: /^Remove/ })).toBeNull();
    expect(
      screen.queryByRole("menuitem", { name: "Add as version" })
    ).toBeNull();
  });

  it("renders 256px image thumbnails case-insensitively across png, jpg, jpeg, webp, gif, and avif", () => {
    for (const name of [
      "cover.JPEG",
      "poster.webp",
      "art.PNG",
      "loop.gif",
      "sleeve.AVIF",
    ]) {
      const { container, unmount } = renderTile({
        ...webUpload,
        name,
        type: "image/jpeg",
        assetPath: `./static/assets/${name}`,
      });
      const img = container.querySelector("img");
      expect(img).not.toBeNull();
      expect(img?.getAttribute("src")).toBe(`/media/assets/${name}?w=256`);
      expect(img?.getAttribute("width")).toBe("40");
      expect(img?.getAttribute("height")).toBe("40");
      unmount();
    }
  });
});
