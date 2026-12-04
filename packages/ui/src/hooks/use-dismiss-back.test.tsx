import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { stubGlobal, unstubAllGlobals } from "@workspace/test/globals";
import { useDismissBack } from "./use-dismiss-back";

function Probe({
  open,
  onDismiss,
  enabled = true,
}: {
  open: boolean;
  onDismiss: () => void;
  enabled?: boolean;
}) {
  useDismissBack(open, onDismiss, enabled);
  return null;
}

afterEach(() => {
  cleanup();
  unstubAllGlobals();
  window.history.replaceState({}, "", "/");
});

describe("useDismissBack", () => {
  it("uses CloseWatcher when supported and destroys on programmatic close", () => {
    const instances: {
      listeners: Set<() => void>;
      destroy: ReturnType<typeof mock>;
      triggerClose: () => void;
    }[] = [];

    class FakeCloseWatcher {
      listeners = new Set<() => void>();
      destroy = mock(() => {});
      constructor() {
        instances.push(this);
      }
      addEventListener(_type: "close", listener: () => void) {
        this.listeners.add(listener);
      }
      removeEventListener(_type: "close", listener: () => void) {
        this.listeners.delete(listener);
      }
      close() {
        this.triggerClose();
      }
      triggerClose() {
        for (const listener of [...this.listeners]) listener();
      }
    }

    stubGlobal("CloseWatcher", FakeCloseWatcher);

    const onDismiss = mock(() => {});
    const view = render(<Probe open onDismiss={onDismiss} />);
    expect(instances).toHaveLength(1);

    act(() => instances[0]!.triggerClose());
    expect(onDismiss).toHaveBeenCalledTimes(1);
    view.unmount();
    expect(instances[0]!.destroy).not.toHaveBeenCalled();

    const onDismiss2 = mock(() => {});
    const view2 = render(<Probe open onDismiss={onDismiss2} />);
    expect(instances).toHaveLength(2);
    view2.rerender(<Probe open={false} onDismiss={onDismiss2} />);
    expect(instances[1]!.destroy).toHaveBeenCalledTimes(1);
    expect(onDismiss2).not.toHaveBeenCalled();
  });

  it("falls back to history.pushState preserving state and dismisses LIFO on popstate", () => {
    stubGlobal("CloseWatcher", undefined);
    window.history.replaceState({ __NA: true, __pjEntry: "e1" }, "", "/page");

    const dismissA = mock(() => {});
    const dismissB = mock(() => {});

    const view = render(
      <>
        <Probe open onDismiss={dismissA} />
        <Probe open onDismiss={dismissB} />
      </>
    );

    const topState = window.history.state as Record<string, unknown>;
    expect(topState.__NA).toBe(true);
    expect(topState.__pjEntry).toBe("e1");
    expect(typeof topState.__pjDismiss).toBe("number");
    const idB = topState.__pjDismiss as number;
    const idA = idB - 1;

    // Simulate first Back press landing on overlay A's state.
    window.history.replaceState(
      { __NA: true, __pjEntry: "e1", __pjDismiss: idA },
      "",
      "/page"
    );
    act(() => {
      window.dispatchEvent(
        new PopStateEvent("popstate", { state: window.history.state })
      );
    });
    expect(dismissB).toHaveBeenCalledTimes(1);
    expect(dismissA).not.toHaveBeenCalled();

    // Simulate second Back press landing back on the original page state.
    window.history.replaceState({ __NA: true, __pjEntry: "e1" }, "", "/page");
    act(() => {
      window.dispatchEvent(
        new PopStateEvent("popstate", { state: window.history.state })
      );
    });
    expect(dismissA).toHaveBeenCalledTimes(1);

    view.unmount();
  });

  it("skips registration when enabled is false", () => {
    stubGlobal("CloseWatcher", undefined);
    window.history.replaceState({ custom: 1 }, "", "/page");

    const onDismiss = mock(() => {});
    const view = render(<Probe open enabled={false} onDismiss={onDismiss} />);

    expect(
      (window.history.state as Record<string, unknown>).__pjDismiss
    ).toBeUndefined();
    act(() => {
      window.dispatchEvent(new PopStateEvent("popstate", { state: {} }));
    });
    expect(onDismiss).not.toHaveBeenCalled();
    view.unmount();
  });

  it("strips the sentinel in place instead of calling history.back when closing changed the URL", () => {
    stubGlobal("CloseWatcher", undefined);
    window.location.href =
      "https://projammr.test/project/5/track/10?studio=overview";
    window.history.replaceState(
      { __NA: true, __pjEntry: "e1" },
      "",
      "/project/5/track/10?studio=overview"
    );

    const back = mock(() => {});
    const origBack = window.history.back;
    window.history.back = back;

    try {
      const onDismiss = mock(() => {});
      const view = render(<Probe open onDismiss={onDismiss} />);
      expect(
        typeof (window.history.state as Record<string, unknown>).__pjDismiss
      ).toBe("number");

      // Simulate URL-driven drawer closing by removing `?studio=overview`
      // while preserving app state on the current entry, then closing.
      window.history.replaceState(
        window.history.state,
        "",
        "/project/5/track/10"
      );
      view.rerender(<Probe open={false} onDismiss={onDismiss} />);

      expect(back).not.toHaveBeenCalled();
      expect(window.location.pathname + window.location.search).toBe(
        "/project/5/track/10"
      );
      expect(
        (window.history.state as Record<string, unknown>).__pjDismiss
      ).toBeUndefined();
      expect((window.history.state as Record<string, unknown>).__pjEntry).toBe(
        "e1"
      );
    } finally {
      window.history.back = origBack;
    }
  });
});
