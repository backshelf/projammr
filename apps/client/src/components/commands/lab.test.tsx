import { NOW_PLAYING_SCOPE } from "@/components/commands/define";
import {
  CommandRegistry,
  ModalScopeBridge,
  useCommandScope,
} from "@/components/commands/provider";
import { LAB_COMMANDS, TRACK_AUDIO_SCOPE } from "@/components/commands/lab";
import type {
  ActionContext,
  CommandContext,
} from "@/components/commands/types";
import type { CompareState } from "@/components/music-player/player-store";
import { DEFAULT_LAB } from "@/lib/dsp/lab-settings";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { useState } from "react";
import {
  Sheet,
  SheetContent,
  SheetTitle,
} from "@workspace/ui/components/sheet";

function makeContext(): ActionContext {
  const setAudition = mock();
  return {
    playerActions: { setAudition },
    player: { getSnapshot: () => ({ lab: { settings: DEFAULT_LAB } }) },
  } as unknown as ActionContext;
}

afterEach(cleanup);

function press(key: string, options: KeyboardEventInit = {}) {
  window.dispatchEvent(new KeyboardEvent("keydown", { key, ...options }));
}

describe("LAB_COMMANDS", () => {
  it("toggles mono on h m and dim on h d, never firing from shift+m or shift+d", () => {
    const context = makeContext();
    render(
      <CommandRegistry commands={LAB_COMMANDS} context={context}>
        {null}
      </CommandRegistry>
    );

    press("M", { shiftKey: true });
    press("D", { shiftKey: true });
    expect(context.playerActions.setAudition).not.toHaveBeenCalled();

    press("h");
    press("m");
    expect(context.playerActions.setAudition).toHaveBeenLastCalledWith({
      stereo: "mono",
    });

    press("h");
    press("d");
    expect(context.playerActions.setAudition).toHaveBeenLastCalledWith({
      dim: true,
    });
  });

  it("gates open-lab on a loaded track", () => {
    const openLab = LAB_COMMANDS.find((c) => c.id === "open-lab")!;
    expect(
      openLab.when!({ currentTrack: null } as unknown as CommandContext)
    ).toBe(false);
    expect(
      openLab.when!({
        currentTrack: { asset: { id: 1 } },
      } as unknown as CommandContext)
    ).toBe(true);
  });
});

describe("toggle-lab under the now-playing sheet", () => {
  type View = "player" | "queue" | "lab";

  function InsideScope({ open }: { open: boolean }) {
    useCommandScope(NOW_PLAYING_SCOPE, undefined, open);
    return null;
  }

  const READY = { comparing: { phase: "ready" } as CompareState };

  function Comparing() {
    useCommandScope(TRACK_AUDIO_SCOPE, READY, true);
    return null;
  }

  function Harness({ swapCompare }: { swapCompare?: () => void }) {
    const [open, setOpen] = useState(false);
    const [view, setView] = useState<View>("player");
    const context = {
      nowPlaying: { open, setOpen, view, setView },
      playerActions: { swapCompare },
    } as unknown as ActionContext;

    return (
      <CommandRegistry commands={LAB_COMMANDS} context={context}>
        <span data-testid="state">{open ? view : "closed"}</span>
        {swapCompare && <Comparing />}
        <ModalScopeBridge>
          <Sheet open={open}>
            <SheetContent>
              <SheetTitle>Now playing</SheetTitle>
              <InsideScope open={open} />
            </SheetContent>
          </Sheet>
        </ModalScopeBridge>
      </CommandRegistry>
    );
  }

  it("opens the sheet on the Lab, then returns it to the player on the second press", () => {
    render(<Harness />);

    act(() => press("l"));
    expect(screen.getByTestId("state").textContent).toBe("lab");

    act(() => press("l"));
    expect(screen.getByTestId("state").textContent).toBe("player");
  });

  it("swaps the track page's comparison from inside the sheet", () => {
    const swapCompare = mock();
    render(<Harness swapCompare={swapCompare} />);

    act(() => press("l"));
    act(() => press("v"));

    expect(swapCompare).toHaveBeenCalledTimes(1);
  });
});
