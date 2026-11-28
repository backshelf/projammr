import { defineCommands } from "@/components/commands/define";
import {
  ENTITY_COMMANDS,
  ENTITY_SCOPE,
  type EntityKeyName,
} from "@/components/commands/entity";
import {
  EntitySurfaceProvider,
  useEntityKey,
} from "@/components/commands/entity-surface";
import { CommandRegistry, useCommands } from "@/components/commands/provider";
import type { ActionContext } from "@/components/commands/types";
import {
  act,
  cleanup,
  render,
  renderHook,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import type { ReactNode } from "react";

const RUN_RENAME = defineCommands(ENTITY_SCOPE, [
  {
    id: "test-run-rename",
    label: "Run rename",
    group: "Track",
    keys: ["z"],
    run: (ctx) => ctx.surface.handler("rename")?.(),
  },
]);

const push = mock();
const CONTEXT = { router: { push } } as unknown as ActionContext;

function press(key: string) {
  act(() => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key }));
  });
}

function Control({
  name = "rename",
  fn,
  enabled = true,
}: {
  name?: EntityKeyName;
  fn: () => void;
  enabled?: boolean;
}) {
  useEntityKey(name, fn, enabled);
  return null;
}

function TrackPage({
  children,
  previousHref = null,
  nextHref = null,
}: {
  children?: ReactNode;
  previousHref?: string | null;
  nextHref?: string | null;
}) {
  return (
    <CommandRegistry
      commands={[...ENTITY_COMMANDS, ...RUN_RENAME]}
      context={CONTEXT}
    >
      <EntitySurfaceProvider previousHref={previousHref} nextHref={nextHref}>
        {children}
      </EntitySurfaceProvider>
    </CommandRegistry>
  );
}

afterEach(() => {
  cleanup();
  push.mockReset();
});

describe("useEntityKey", () => {
  it("is a no-op outside EntitySurfaceProvider", () => {
    const fn = mock();
    expect(() => renderHook(() => useEntityKey("rename", fn))).not.toThrow();

    render(
      <CommandRegistry commands={RUN_RENAME} context={CONTEXT}>
        <Control fn={fn} />
      </CommandRegistry>
    );
    press("z");
    expect(fn).not.toHaveBeenCalled();
  });

  it("registers, toggles, updates to the latest closure, and cleans up on unmount", () => {
    const first = mock();
    const second = mock();
    const { rerender } = render(
      <TrackPage>
        <Control fn={first} enabled={false} />
      </TrackPage>
    );
    press("z");
    expect(first).not.toHaveBeenCalled();

    rerender(
      <TrackPage>
        <Control fn={first} enabled />
      </TrackPage>
    );
    press("z");
    expect(first).toHaveBeenCalledTimes(1);

    rerender(
      <TrackPage>
        <Control fn={second} enabled />
      </TrackPage>
    );
    press("z");
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);

    rerender(<TrackPage />);
    press("z");
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("reflects handler registration immediately in command availability", () => {
    function Listed() {
      const rename = useCommands().find(
        (command) => command.id === "rename-track"
      );
      return <output data-testid="rename">{String(rename?.available)}</output>;
    }
    const available = () => screen.getByTestId("rename").textContent;
    const page = (enabled: boolean) => (
      <TrackPage>
        <Listed />
        <Control fn={mock()} enabled={enabled} />
      </TrackPage>
    );
    const { rerender } = render(page(false));
    expect(available()).toBe("false");

    rerender(page(true));
    expect(available()).toBe("true");

    rerender(page(false));
    expect(available()).toBe("false");
  });
});

describe("EntitySurfaceProvider", () => {
  it("navigates running-order neighbours while mounted, ignores missing ones, and withdraws on unmount", () => {
    const page = (
      mounted: boolean,
      previousHref: string | null = "/prev",
      nextHref: string | null = "/next"
    ) => (
      <CommandRegistry commands={ENTITY_COMMANDS} context={CONTEXT}>
        {mounted && (
          <EntitySurfaceProvider
            previousHref={previousHref}
            nextHref={nextHref}
          >
            {null}
          </EntitySurfaceProvider>
        )}
      </CommandRegistry>
    );

    const { rerender } = render(page(true, null, null));
    press("{");
    press("}");
    expect(push).not.toHaveBeenCalled();

    rerender(page(true, "/prev", "/next"));
    press("{");
    press("}");
    expect(push.mock.calls).toEqual([["/prev"], ["/next"]]);

    rerender(page(false));
    press("{");
    expect(push).toHaveBeenCalledTimes(2);
  });
});
