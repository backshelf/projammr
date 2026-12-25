import {
  BOARD_COMMANDS,
  BOARD_SCOPE,
  type BoardSurface,
} from "@/components/commands/board";
import {
  GRID_COMMANDS,
  GRID_SCOPE,
  type GridSurface,
} from "@/components/commands/grid";
import {
  NOTEBOOK_COMMANDS,
  NOTEBOOK_SCOPE,
  type NotebookSurface,
} from "@/components/commands/notebook";
import { PLAYER_COMMANDS } from "@/components/commands/player";
import {
  CommandRegistry,
  useCommandScope,
} from "@/components/commands/provider";
import {
  QUEUE_COMMANDS,
  QUEUE_SCOPE,
  type QueueSurface,
} from "@/components/commands/queue";
import {
  TABLE_COMMANDS,
  TABLE_SCOPE,
  type TableSurface,
} from "@/components/commands/tables";
import type { ActionContext } from "@/components/commands/types";
import type { CommandScope } from "@/components/commands/define";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

afterEach(cleanup);

function dispatchKey(
  key: string,
  options: { repeat?: boolean; shiftKey?: boolean } = {}
) {
  const event = new KeyboardEvent("keydown", {
    key,
    repeat: options.repeat ?? false,
    shiftKey: options.shiftKey ?? false,
    cancelable: true,
  });
  window.dispatchEvent(event);
  return event;
}

function ScopePusher<Surface>({
  scope,
  surface,
}: {
  scope: CommandScope<Surface>;
  surface: Surface;
}) {
  useCommandScope(scope, surface, true);
  return null;
}

const STUB_CONTEXT = {} as ActionContext;

describe("client command key-repeat opt-in", () => {
  it("repeats grid move and extend shortcuts while consuming held events", () => {
    const surface: GridSurface = {
      move: mock(),
      extend: mock(),
      selectAll: mock(),
      copy: mock(),
      enter: mock(),
    };

    render(
      <CommandRegistry commands={GRID_COMMANDS} context={STUB_CONTEXT}>
        <ScopePusher scope={GRID_SCOPE} surface={surface} />
      </CommandRegistry>
    );

    const moveFirst = dispatchKey("ArrowDown");
    const moveRepeat = dispatchKey("ArrowDown", { repeat: true });
    const extendFirst = dispatchKey("ArrowRight", { shiftKey: true });
    const extendRepeat = dispatchKey("ArrowRight", {
      shiftKey: true,
      repeat: true,
    });

    expect(moveFirst.defaultPrevented).toBe(true);
    expect(moveRepeat.defaultPrevented).toBe(true);
    expect(extendFirst.defaultPrevented).toBe(true);
    expect(extendRepeat.defaultPrevented).toBe(true);
    expect((surface.move as ReturnType<typeof mock>).mock.calls).toEqual([
      ["down"],
      ["down"],
    ]);
    expect((surface.extend as ReturnType<typeof mock>).mock.calls).toEqual([
      ["right"],
      ["right"],
    ]);
  });

  it("repeats table row navigation while firing archive-row once and consuming its repeat", () => {
    const surface: TableSurface = {
      moveCursor: mock(),
      jumpCursor: mock(),
      selectAll: null,
      open: null,
      peek: null,
      toggleSelected: null,
      rename: null,
      archive: mock(),
      addToCollection: null,
      setStatus: null,
      setPriority: null,
      focusSearch: null,
      clear: null,
    };

    render(
      <CommandRegistry commands={TABLE_COMMANDS} context={STUB_CONTEXT}>
        <ScopePusher scope={TABLE_SCOPE} surface={surface} />
      </CommandRegistry>
    );

    dispatchKey("j");
    const jRepeat = dispatchKey("j", { repeat: true });
    dispatchKey("k");
    const kRepeat = dispatchKey("k", { repeat: true });
    dispatchKey("e");
    const archiveRepeat = dispatchKey("e", { repeat: true });

    expect(jRepeat.defaultPrevented).toBe(true);
    expect(kRepeat.defaultPrevented).toBe(true);
    expect(archiveRepeat.defaultPrevented).toBe(true);
    expect((surface.moveCursor as ReturnType<typeof mock>).mock.calls).toEqual([
      [1, 1],
      [1, 1],
      [-1, 1],
      [-1, 1],
    ]);
    expect(surface.archive).toHaveBeenCalledTimes(1);
  });

  it("repeats board focus moves while firing status-move mutations once", () => {
    const surface: BoardSurface = {
      moveFocus: mock(),
      open: mock(),
      moveCard: mock(),
      canMoveLeft: true,
      canMoveRight: true,
    };

    render(
      <CommandRegistry commands={BOARD_COMMANDS} context={STUB_CONTEXT}>
        <ScopePusher scope={BOARD_SCOPE} surface={surface} />
      </CommandRegistry>
    );

    dispatchKey("ArrowDown");
    dispatchKey("ArrowDown", { repeat: true });
    dispatchKey("h");
    dispatchKey("h", { repeat: true });
    dispatchKey("ArrowRight", { shiftKey: true });
    const moveCardRepeat = dispatchKey("ArrowRight", {
      shiftKey: true,
      repeat: true,
    });

    expect(moveCardRepeat.defaultPrevented).toBe(true);
    expect((surface.moveFocus as ReturnType<typeof mock>).mock.calls).toEqual([
      ["down", 1],
      ["down", 1],
      ["left"],
      ["left"],
    ]);
    expect(surface.moveCard).toHaveBeenCalledTimes(1);
  });

  it("repeats player seek, jump, volume, and speed steps while firing toggles once and consuming space repeats", () => {
    let progress = 30;
    let volume = 0.5;
    let speed = 1;
    const seek = mock((value: number) => {
      progress = value;
    });
    const setVolume = mock((value: number) => {
      volume = value;
    });
    const setSpeed = mock((value: number) => {
      speed = value;
    });
    const togglePlay = mock();
    const toggleMute = mock();
    const toggleShuffle = mock();
    const cycleRepeat = mock();
    const setOpen = mock();
    const setView = mock();

    const track = { id: 1 } as unknown as NonNullable<
      ActionContext["currentTrack"]
    >;
    const context = {
      player: {
        getSnapshot: () => ({
          current: track,
          duration: 200,
          prefs: { volume },
          lab: { settings: { speed } },
        }),
        getProgress: () => progress,
      },
      playerActions: {
        seek,
        setVolume,
        setSpeed,
        setLabBypass: mock(),
        togglePlay,
        toggleMute,
        toggleShuffle,
        cycleRepeat,
      },
      currentTrack: track,
      duration: 200,
      playback: { seekSmallSeconds: 5, seekLargeSeconds: 15 },
      nowPlaying: { open: false, setOpen, setView },
    } as unknown as ActionContext;

    render(
      <CommandRegistry commands={PLAYER_COMMANDS} context={context}>
        <div />
      </CommandRegistry>
    );

    dispatchKey("ArrowRight");
    dispatchKey("ArrowRight", { repeat: true });
    expect(seek.mock.calls).toEqual([[35], [40]]);

    dispatchKey("ArrowLeft", { shiftKey: true });
    dispatchKey("ArrowLeft", { shiftKey: true, repeat: true });
    expect(seek.mock.calls.slice(2)).toEqual([[25], [10]]);

    dispatchKey("=");
    dispatchKey("=", { repeat: true });
    expect(setVolume.mock.calls).toEqual([[0.55], [0.6]]);

    dispatchKey("-");
    dispatchKey("-", { repeat: true });
    expect(setVolume.mock.calls.slice(2)).toEqual([[0.55], [0.5]]);

    dispatchKey(">", { shiftKey: true });
    dispatchKey(">", { shiftKey: true, repeat: true });
    expect(setSpeed.mock.calls).toEqual([[1.05], [1.1]]);

    dispatchKey("<", { shiftKey: true });
    dispatchKey("<", { shiftKey: true, repeat: true });
    expect(setSpeed.mock.calls.slice(2)).toEqual([[1.05], [1]]);

    // Toggles fire once and consume repeated presses.
    dispatchKey(" ");
    const spaceRepeat = dispatchKey(" ", { repeat: true });
    dispatchKey("m");
    const muteRepeat = dispatchKey("m", { repeat: true });
    dispatchKey("p");
    const nowPlayingRepeat = dispatchKey("p", { repeat: true });
    dispatchKey("S", { shiftKey: true });
    const shuffleRepeat = dispatchKey("S", { shiftKey: true, repeat: true });
    dispatchKey("R", { shiftKey: true });
    const cycleRepeatKey = dispatchKey("R", { shiftKey: true, repeat: true });

    expect(spaceRepeat.defaultPrevented).toBe(true);
    expect(muteRepeat.defaultPrevented).toBe(true);
    expect(nowPlayingRepeat.defaultPrevented).toBe(true);
    expect(shuffleRepeat.defaultPrevented).toBe(true);
    expect(cycleRepeatKey.defaultPrevented).toBe(true);
    expect(togglePlay).toHaveBeenCalledTimes(1);
    expect(toggleMute).toHaveBeenCalledTimes(1);
    expect(setOpen).toHaveBeenCalledTimes(1);
    expect(toggleShuffle).toHaveBeenCalledTimes(1);
    expect(cycleRepeat).toHaveBeenCalledTimes(1);
  });

  it("repeats queue navigation while firing queue-remove once", () => {
    const surface: QueueSurface = {
      next: mock(),
      previous: mock(),
      remove: mock(),
      jump: mock(),
    };

    render(
      <CommandRegistry commands={QUEUE_COMMANDS} context={STUB_CONTEXT}>
        <ScopePusher scope={QUEUE_SCOPE} surface={surface} />
      </CommandRegistry>
    );

    dispatchKey("j");
    dispatchKey("j", { repeat: true });
    dispatchKey("k");
    dispatchKey("k", { repeat: true });
    dispatchKey("x");
    const removeRepeat = dispatchKey("x", { repeat: true });

    expect(removeRepeat.defaultPrevented).toBe(true);
    expect(surface.next).toHaveBeenCalledTimes(2);
    expect(surface.previous).toHaveBeenCalledTimes(2);
    expect(surface.remove).toHaveBeenCalledTimes(1);
  });

  it("repeats notebook note navigation shortcuts", () => {
    const surface: NotebookSurface = {
      step: mock(),
      focusFilter: mock(),
    };

    render(
      <CommandRegistry commands={NOTEBOOK_COMMANDS} context={STUB_CONTEXT}>
        <ScopePusher scope={NOTEBOOK_SCOPE} surface={surface} />
      </CommandRegistry>
    );

    dispatchKey("j");
    dispatchKey("j", { repeat: true });
    dispatchKey("k");
    dispatchKey("k", { repeat: true });

    expect((surface.step as ReturnType<typeof mock>).mock.calls).toEqual([
      [1],
      [1],
      [-1],
      [-1],
    ]);
  });
});
