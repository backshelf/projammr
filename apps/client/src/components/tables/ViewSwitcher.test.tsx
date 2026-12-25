import { CommandRegistry } from "@/components/commands/provider";
import type { ActionContext } from "@/components/commands/types";
import { VIEW_COMMANDS } from "@/components/commands/views";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import type { ReactNode } from "react";

const router = {
  push: mock(),
  replace: mock(),
  refresh: mock(),
  prefetch: mock(),
};

mock.module("next/navigation", () => ({
  useRouter: mock(() => router),
  usePathname: mock(() => "/project/1/tracks"),
  useSearchParams: mock(() => new URLSearchParams("view=board")),
}));

const { ViewSwitcher } = await import("./ViewSwitcher");

afterEach(() => {
  cleanup();
  router.push.mockClear();
});

describe("ViewSwitcher", () => {
  it("writes view=list and view=board explicitly with scroll: false on click even without a command registry", () => {
    render(<ViewSwitcher current="board" projectId={1} place="track" />);
    fireEvent.click(screen.getByText("List"));
    expect(router.push).toHaveBeenCalledWith("/project/1/tracks?view=list", {
      scroll: false,
    });

    cleanup();
    render(<ViewSwitcher current="list" projectId={1} place="track" />);
    fireEvent.click(screen.getByText("Board"));
    expect(router.push).toHaveBeenCalledWith("/project/1/tracks?view=board", {
      scroll: false,
    });
  });

  it("toggles between list and board on b with scroll: false, following prop updates, and stops on unmount", () => {
    const registry = (children: ReactNode) => (
      <CommandRegistry commands={VIEW_COMMANDS} context={{} as ActionContext}>
        {children}
      </CommandRegistry>
    );
    const pressB = () =>
      act(() => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "b" }));
      });

    const { rerender, unmount } = render(
      registry(<ViewSwitcher current="list" projectId={1} place="track" />)
    );
    pressB();
    expect(router.push).toHaveBeenCalledWith("/project/1/tracks?view=board", {
      scroll: false,
    });

    router.push.mockClear();
    rerender(
      registry(<ViewSwitcher current="board" projectId={1} place="track" />)
    );
    pressB();
    expect(router.push).toHaveBeenCalledWith("/project/1/tracks?view=list", {
      scroll: false,
    });

    router.push.mockClear();
    unmount();
    pressB();
    expect(router.push).not.toHaveBeenCalled();
  });
});
