import { CommandRegistry } from "@/components/commands/provider";
import { PEEK_COMMANDS, PEEK_SCOPE } from "@/components/commands/peek";
import { PLAYER_COMMANDS } from "@/components/commands/player";
import { useCommandScope } from "@/components/commands/provider";
import type { ActionContext } from "@/components/commands/types";
import { DEFAULT_PLAYBACK } from "@/lib/policies/playback";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

function makeContext(overrides: Record<string, unknown> = {}): ActionContext {
  return {
    player: { getSnapshot: () => ({ current: null, duration: 0 }) },
    playerActions: { seek: mock() },
    playback: DEFAULT_PLAYBACK,
    ...overrides,
  } as unknown as ActionContext;
}

function press(key: string) {
  window.dispatchEvent(new KeyboardEvent("keydown", { key }));
}

function Pusher({
  previous,
  next,
  nextLoading,
}: {
  previous?: () => void;
  next?: () => void;
  nextLoading: boolean;
}) {
  useCommandScope(PEEK_SCOPE, { previous, next, nextLoading }, true);
  return null;
}

afterEach(cleanup);

describe("PEEK_COMMANDS", () => {
  it("steps rows on arrows and j/k", () => {
    const previous = mock();
    const next = mock();
    render(
      <CommandRegistry commands={PEEK_COMMANDS} context={makeContext()}>
        <Pusher previous={previous} next={next} nextLoading={false} />
      </CommandRegistry>
    );

    press("ArrowLeft");
    press("k");
    press("ArrowRight");
    press("j");

    expect(previous).toHaveBeenCalledTimes(2);
    expect(next).toHaveBeenCalledTimes(2);
  });

  it("ignores next while loading and ignores a missing end", () => {
    const previous = mock();
    const next = mock();
    render(
      <CommandRegistry commands={PEEK_COMMANDS} context={makeContext()}>
        <Pusher previous={undefined} next={next} nextLoading />
      </CommandRegistry>
    );

    press("ArrowLeft");
    press("ArrowRight");
    press("j");

    expect(previous).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it("outranks global player seek arrows while open and restores seek once closed", () => {
    const seek = mock();
    const next = mock();
    const context = makeContext({
      player: {
        getSnapshot: () => ({ current: { id: 1 }, duration: 100 }),
        getProgress: () => 10,
      },
      playerActions: { seek },
    });

    const { rerender } = render(
      <CommandRegistry
        commands={[...PLAYER_COMMANDS, ...PEEK_COMMANDS]}
        context={context}
      >
        <Pusher previous={undefined} next={next} nextLoading={false} />
      </CommandRegistry>
    );

    press("ArrowRight");
    expect(next).toHaveBeenCalledTimes(1);
    expect(seek).not.toHaveBeenCalled();

    rerender(
      <CommandRegistry
        commands={[...PLAYER_COMMANDS, ...PEEK_COMMANDS]}
        context={context}
      >
        {null}
      </CommandRegistry>
    );

    press("ArrowRight");
    expect(seek).toHaveBeenCalledTimes(1);
  });
});
