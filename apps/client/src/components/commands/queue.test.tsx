import { CommandRegistry } from "@/components/commands/provider";
import { QUEUE_COMMANDS } from "@/components/commands/queue";
import type { ActionContext } from "@/components/commands/types";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

const nowPlaying = (open: boolean, view: string) => ({
  open,
  view,
  setOpen: mock(),
  setView: mock(),
});

function press(key: string) {
  window.dispatchEvent(new KeyboardEvent("keydown", { key }));
}

afterEach(cleanup);

describe("show-queue", () => {
  it("opens or switches the sheet to queue on q, and closes it when already showing the queue", () => {
    const closed = nowPlaying(false, "player");
    const { rerender } = render(
      <CommandRegistry
        commands={QUEUE_COMMANDS}
        context={{ nowPlaying: closed } as unknown as ActionContext}
      >
        <div />
      </CommandRegistry>
    );
    press("q");
    expect(closed.setView).toHaveBeenCalledWith("queue");
    expect(closed.setOpen).toHaveBeenCalledWith(true);

    const onPlayer = nowPlaying(true, "player");
    rerender(
      <CommandRegistry
        commands={QUEUE_COMMANDS}
        context={{ nowPlaying: onPlayer } as unknown as ActionContext}
      >
        <div />
      </CommandRegistry>
    );
    press("q");
    expect(onPlayer.setView).toHaveBeenCalledWith("queue");
    expect(onPlayer.setOpen).toHaveBeenCalledWith(true);

    const onQueue = nowPlaying(true, "queue");
    rerender(
      <CommandRegistry
        commands={QUEUE_COMMANDS}
        context={{ nowPlaying: onQueue } as unknown as ActionContext}
      >
        <div />
      </CommandRegistry>
    );
    press("q");
    expect(onQueue.setOpen).toHaveBeenCalledWith(false);
    expect(onQueue.setView).not.toHaveBeenCalled();
  });
});
