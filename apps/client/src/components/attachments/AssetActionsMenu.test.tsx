import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import type { ProvenanceAsset } from "@/components/attachments/AssetProvenance";
import type {
  MusicPlayerTrack,
  PlayableAsset,
} from "@/components/music-player/types";
import { DropdownMenuItem } from "@workspace/ui/components/dropdown-menu";
import { MotionProvider } from "@workspace/ui/components/motion-provider";
import { rowPlay, rowPlayAlways } from "@workspace/ui/components/table";

const playNow = mock();
const playNext = mock();
const enqueue = mock();
const realPlayerHooks = await import("@/components/music-player/player-hooks");
mock.module("@/components/music-player/player-hooks", () => ({
  ...realPlayerHooks,
  usePlayerActions: () => ({ playNow, playNext, enqueue }),
}));

const { AssetActionsMenu } = await import("./AssetActionsMenu");

type MenuAsset = ProvenanceAsset & PlayableAsset;

const audioAsset: MenuAsset = {
  id: 42,
  name: "bounce.wav",
  assetPath: "42/bounce.wav",
  createdAt: "2026-03-01T10:00:00.000Z",
  localFilepath: "/Music/Bounces/bounce.wav",
  localFileCreatedAt: "2026-02-20T09:00:00.000Z",
  localFileUpdatedAt: "2026-02-21T09:00:00.000Z",
  localFileMachineName: "Studio Mac",
  fingerprint: null,
  uploadedBy: null,
};

const textAsset: MenuAsset = {
  ...audioAsset,
  id: 43,
  name: "notes.txt",
  assetPath: "43/notes.txt",
  localFilepath: null,
  localFileCreatedAt: null,
  localFileUpdatedAt: null,
  localFileMachineName: null,
  uploadedBy: { id: "u1", name: "Mira", image: null },
};

const makePlayable = (asset: MenuAsset): MusicPlayerTrack[] => [
  { asset, ownerType: "track", ownerId: 7 },
];

afterEach(() => {
  cleanup();
  for (const fn of [playNow, playNext, enqueue]) fn.mockClear();
});

async function openMenu(assetName: string) {
  await act(async () => {
    fireEvent.click(
      screen.getByRole("button", { name: `Options for ${assetName}` })
    );
  });
  return screen.findByRole("menu");
}

describe("AssetActionsMenu", () => {
  it("renders playback triggers, audio items, and slots with separators only where needed", async () => {
    const onExtra = mock();
    const onDelete = mock();

    // Audio + extra audio item + destructive item -> 2 separators
    render(
      <AssetActionsMenu
        asset={audioAsset}
        playable={makePlayable(audioAsset)}
        audioExtraItems={
          <DropdownMenuItem onSelect={onExtra}>
            Add as track audio
          </DropdownMenuItem>
        }
        destructiveItem={
          <DropdownMenuItem variant="destructive" onSelect={onDelete}>
            Delete
          </DropdownMenuItem>
        }
      />,
      { wrapper: MotionProvider }
    );

    const playable = makePlayable(audioAsset);
    fireEvent.click(screen.getByRole("button", { name: "Play bounce.wav" }));
    expect(playNow).toHaveBeenCalledWith(playable);

    await openMenu("bounce.wav");
    expect(screen.getAllByRole("separator")).toHaveLength(2);
    expect(screen.getByRole("menuitem", { name: "Play" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "Play next" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "Add to queue" })).toBeTruthy();
    expect(
      screen.getByRole("menuitem", { name: "Add as track audio" })
    ).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "Delete" })).toBeTruthy();

    fireEvent.click(
      screen.getByRole("menuitem", { name: "Add as track audio" })
    );
    expect(onExtra).toHaveBeenCalledTimes(1);

    await openMenu("bounce.wav");
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
    expect(onDelete).toHaveBeenCalledTimes(1);

    // Non-audio with no destructive item -> 0 separators, no audio items
    cleanup();
    render(
      <AssetActionsMenu
        asset={textAsset}
        playable={makePlayable(textAsset)}
        audioExtraItems={
          <DropdownMenuItem onSelect={onExtra}>
            Add as track audio
          </DropdownMenuItem>
        }
      />,
      { wrapper: MotionProvider }
    );
    expect(screen.queryByRole("button", { name: "Play notes.txt" })).toBeNull();
    await openMenu("notes.txt");
    expect(screen.queryAllByRole("separator")).toHaveLength(0);
    expect(screen.queryByRole("menuitem", { name: "Play" })).toBeNull();
    expect(
      screen.queryByRole("menuitem", { name: "Add as track audio" })
    ).toBeNull();

    // Non-audio with destructive item -> 1 separator
    cleanup();
    render(
      <AssetActionsMenu
        asset={textAsset}
        playable={makePlayable(textAsset)}
        destructiveItem={
          <DropdownMenuItem variant="destructive" onSelect={onDelete}>
            Delete
          </DropdownMenuItem>
        }
      />,
      { wrapper: MotionProvider }
    );
    await openMenu("notes.txt");
    expect(screen.getAllByRole("separator")).toHaveLength(1);
    expect(screen.getByRole("menuitem", { name: "Delete" })).toBeTruthy();
  });

  it("supports playClassName override and triggerDisabled", () => {
    const { container, rerender } = render(
      <AssetActionsMenu
        asset={audioAsset}
        playable={makePlayable(audioAsset)}
      />,
      { wrapper: MotionProvider }
    );
    const group = container.querySelector(".group\\/play");
    expect(group?.className).toContain(rowPlay);
    expect(
      screen
        .getByRole("button", { name: "Options for bounce.wav" })
        .hasAttribute("disabled")
    ).toBe(false);

    rerender(
      <AssetActionsMenu
        asset={audioAsset}
        playable={makePlayable(audioAsset)}
        playClassName={rowPlayAlways}
        triggerDisabled
      />
    );
    expect(group?.className).toContain(rowPlayAlways);
    expect(
      screen
        .getByRole("button", { name: "Options for bounce.wav" })
        .hasAttribute("disabled")
    ).toBe(true);
  });

  it("notifies onMenuOpenChange and onOverlayOpenChange across menu, details popover, and download dialog", async () => {
    const onMenuOpenChange = mock();
    const onOverlayOpenChange = mock();

    const { container } = render(
      <AssetActionsMenu
        asset={audioAsset}
        playable={makePlayable(audioAsset)}
        onMenuOpenChange={onMenuOpenChange}
        onOverlayOpenChange={onOverlayOpenChange}
      />,
      { wrapper: MotionProvider }
    );

    const group = container.querySelector(".group\\/play");
    expect(onOverlayOpenChange).not.toHaveBeenCalled();
    expect(group?.hasAttribute("data-active")).toBe(false);

    // Open menu -> menuOpen and overlayOpen both true, data-active set
    await openMenu("bounce.wav");
    expect(onMenuOpenChange).toHaveBeenCalledWith(true);
    expect(onOverlayOpenChange).toHaveBeenLastCalledWith(true);
    expect(group?.getAttribute("data-active")).toBe("true");

    // Choose Details -> menu closes, provenance popover opens with overlayOpen & data-active true
    await act(async () => {
      fireEvent.click(screen.getByRole("menuitem", { name: "Details" }));
    });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Copy path" })).toBeTruthy()
    );
    expect(onMenuOpenChange).toHaveBeenLastCalledWith(false);
    expect(onOverlayOpenChange).toHaveBeenLastCalledWith(true);
    expect(group?.getAttribute("data-active")).toBe("true");

    // Close popover with Escape -> overlayOpen false, data-active cleared
    await act(async () => {
      fireEvent.keyDown(document.activeElement ?? document.body, {
        key: "Escape",
      });
    });
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Copy path" })).toBeNull()
    );
    expect(onOverlayOpenChange).toHaveBeenLastCalledWith(false);
    expect(group?.hasAttribute("data-active")).toBe(false);

    // Choose Download -> dialog opens and keeps overlayOpen true until closed
    await openMenu("bounce.wav");
    await act(async () => {
      fireEvent.click(screen.getByRole("menuitem", { name: "Download" }));
    });
    await screen.findByRole("dialog");
    expect(onOverlayOpenChange).toHaveBeenLastCalledWith(true);

    await act(async () => {
      fireEvent.click(screen.getAllByRole("button", { name: "Close" })[0]!);
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(onOverlayOpenChange).toHaveBeenLastCalledWith(false);
  });

  it("wires Play, Play next, and Add to queue menu items to player actions", async () => {
    const playable = makePlayable(audioAsset);
    render(<AssetActionsMenu asset={audioAsset} playable={playable} />, {
      wrapper: MotionProvider,
    });

    await openMenu("bounce.wav");
    fireEvent.click(screen.getByRole("menuitem", { name: "Play" }));
    expect(playNow).toHaveBeenCalledWith(playable);

    await openMenu("bounce.wav");
    fireEvent.click(screen.getByRole("menuitem", { name: "Play next" }));
    expect(playNext).toHaveBeenCalledWith(playable);

    await openMenu("bounce.wav");
    fireEvent.click(screen.getByRole("menuitem", { name: "Add to queue" }));
    expect(enqueue).toHaveBeenCalledWith(playable);
  });
});
