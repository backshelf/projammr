import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { MotionProvider } from "@workspace/ui/components/motion-provider";

const toggleMock = mock(async () => {});
const queueNextMock = mock(async () => {});
const queueLastMock = mock(async () => {});

mock.module("@/components/music-player/use-playback", () => ({
  usePlayback: () => ({
    isLoaded: false,
    showPause: false,
    loading: false,
    toggle: toggleMock,
    playInContext: mock(async () => {}),
    queueNext: queueNextMock,
    queueLast: queueLastMock,
  }),
}));

const { RowActionSheet } = await import("./RowActionSheet");

afterEach(() => {
  cleanup();
  toggleMock.mockClear();
  queueNextMock.mockClear();
  queueLastMock.mockClear();
});

describe("RowActionSheet", () => {
  it("renders Play, Play next, and Add to queue for playable tracks and wires queue actions", async () => {
    const onOpenChange = mock<(open: boolean) => void>();

    render(
      <RowActionSheet
        open
        onOpenChange={onOpenChange}
        title="Midnight Echo"
        config={{
          playback: { kind: "track", id: 10, title: "Midnight Echo" },
        }}
        target={{ count: 1, label: "track" }}
        play={{ kind: "track", id: 10, title: "Midnight Echo" }}
      />,
      { wrapper: MotionProvider }
    );

    // Only one Play button (no duplicate from ActionItems) plus queue entries.
    expect(screen.getAllByRole("button", { name: "Play" })).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Play next" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add to queue" })).toBeTruthy();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Play next" }));
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("handles Rename inline without calling desktop onRename and validates empty input", async () => {
    const onOpenChange = mock<(open: boolean) => void>();
    const desktopRename = mock(() => {});
    const onRenameSave = mock<(next: string) => Promise<boolean>>(
      async () => true
    );

    render(
      <RowActionSheet
        open
        onOpenChange={onOpenChange}
        title="Midnight Echo"
        config={{ onRename: desktopRename }}
        target={{ count: 1, label: "track" }}
        onRenameSave={onRenameSave}
      />,
      { wrapper: MotionProvider }
    );

    fireEvent.click(screen.getByRole("button", { name: "Rename" }));
    expect(desktopRename).not.toHaveBeenCalled();

    const input = screen.getByLabelText<HTMLInputElement>("New title");
    expect(input.value).toBe("Midnight Echo");

    fireEvent.change(input, { target: { value: "   " } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });
    expect(screen.getByRole("alert").textContent).toBe("Title is required");
    expect(onRenameSave).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: "  Dawn Chorus " } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });

    expect(onRenameSave).toHaveBeenCalledWith("Dawn Chorus");
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(desktopRename).not.toHaveBeenCalled();
  });
});
