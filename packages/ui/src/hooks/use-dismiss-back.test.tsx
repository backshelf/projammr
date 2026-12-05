import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { stubGlobal, unstubAllGlobals } from "@workspace/test/globals";
import { shallowUrl } from "@workspace/ui/lib/shallow-url";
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

/**
 * Simulates a real browser history stack + Next.js AppRouter history patch so
 * tests can inspect every history entry (E0, E1, ...) across `pushState`,
 * `replaceState`, and `history.back()` with real `popstate` dispatch.
 */
function installHistoryStack(
  initialEntries: Array<{ url: string; state: unknown }>
) {
  const entries = initialEntries.map((e) => ({ ...e }));
  let index = entries.length - 1;
  const origPush = window.history.pushState.bind(window.history);
  const origReplace = window.history.replaceState.bind(window.history);
  const origBack = window.history.back.bind(window.history);
  const syncedUrls: string[] = [];

  const syncWindow = () => {
    const current = entries[index]!;
    origReplace(current.state, "", current.url);
  };
  syncWindow();

  const copyNextInternal = (data: unknown) => {
    const current = (entries[index]?.state ?? {}) as Record<string, unknown>;
    const merged: Record<string, unknown> =
      data && typeof data === "object"
        ? { ...(data as Record<string, unknown>) }
        : {};
    if (current.__NA) merged.__NA = current.__NA;
    if (current.__PRIVATE_NEXTJS_INTERNALS_TREE) {
      merged.__PRIVATE_NEXTJS_INTERNALS_TREE =
        current.__PRIVATE_NEXTJS_INTERNALS_TREE;
    }
    return merged;
  };

  window.history.pushState = (
    data: unknown,
    _unused: string,
    url?: string | URL | null
  ) => {
    const record =
      data && typeof data === "object"
        ? (data as Record<string, unknown>)
        : null;
    const resolvedUrl = url != null ? String(url) : entries[index]!.url;
    const nextState =
      record?.__NA || record?._N ? data : copyNextInternal(data);
    if (!record?.__NA && !record?._N && url) {
      syncedUrls.push(resolvedUrl);
    }
    entries.splice(index + 1);
    entries.push({ url: resolvedUrl, state: nextState });
    index = entries.length - 1;
    syncWindow();
  };

  window.history.replaceState = (
    data: unknown,
    _unused: string,
    url?: string | URL | null
  ) => {
    const record =
      data && typeof data === "object"
        ? (data as Record<string, unknown>)
        : null;
    const resolvedUrl = url != null ? String(url) : entries[index]!.url;
    const nextState =
      record?.__NA || record?._N ? data : copyNextInternal(data);
    if (!record?.__NA && !record?._N && url) {
      syncedUrls.push(resolvedUrl);
    }
    entries[index] = { url: resolvedUrl, state: nextState };
    syncWindow();
  };

  window.history.back = () => {
    if (index <= 0) return;
    index -= 1;
    syncWindow();
    window.dispatchEvent(
      new PopStateEvent("popstate", { state: entries[index]!.state })
    );
  };

  return {
    entries,
    get index() {
      return index;
    },
    get current() {
      return entries[index]!;
    },
    syncedUrls,
    restore() {
      window.history.pushState = origPush;
      window.history.replaceState = origReplace;
      window.history.back = origBack;
    },
  };
}

afterEach(() => {
  cleanup();
  unstubAllGlobals();
  window.history.replaceState(null, "", "/");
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

  it("falls back to shallowUrl.push preserving app state without leaking Next keys and dismisses LIFO on popstate", () => {
    stubGlobal("CloseWatcher", undefined);
    window.location.href = "https://projammr.test/page";
    const stack = installHistoryStack([
      {
        url: "/page",
        state: { __NA: true, __pj: { entry: "e1" } },
      },
    ]);

    try {
      const dismissA = mock(() => {});
      const dismissB = mock(() => {});

      const view = render(
        <>
          <Probe open onDismiss={dismissA} />
          <Probe open onDismiss={dismissB} />
        </>
      );

      expect(stack.index).toBe(2);
      const topState = window.history.state as Record<string, unknown>;
      expect(topState.__NA).toBe(true);
      expect(shallowUrl.readState()).toMatchObject({ entry: "e1" });
      expect(typeof shallowUrl.readState().dismiss).toBe("number");

      // First Back press lands on overlay A's sentinel.
      act(() => {
        window.history.back();
      });
      expect(dismissB).toHaveBeenCalledTimes(1);
      expect(dismissA).not.toHaveBeenCalled();

      // Second Back press lands back on the original page entry.
      act(() => {
        window.history.back();
      });
      expect(dismissA).toHaveBeenCalledTimes(1);
      expect(stack.index).toBe(0);
      expect(shallowUrl.readState()).toEqual({ entry: "e1" });

      view.unmount();
    } finally {
      stack.restore();
    }
  });

  it("skips registration when enabled is false", () => {
    stubGlobal("CloseWatcher", undefined);
    window.history.replaceState({ __pj: { entry: "e1" } }, "", "/page");

    const onDismiss = mock(() => {});
    const view = render(<Probe open enabled={false} onDismiss={onDismiss} />);

    expect(shallowUrl.readState().dismiss).toBeUndefined();
    act(() => {
      window.dispatchEvent(new PopStateEvent("popstate", { state: {} }));
    });
    expect(onDismiss).not.toHaveBeenCalled();
    view.unmount();
  });

  it("pops the sentinel and rewrites E0 when programmatic close clears overlay query params so Back leaves the page", () => {
    stubGlobal("CloseWatcher", undefined);
    window.location.href = "https://projammr.test/project/5/track/10";
    const stack = installHistoryStack([
      { url: "/project/5/track/all", state: { __NA: true } },
      {
        url: "/project/5/track/10",
        state: { __NA: true, __pj: { entry: "e1" } },
      },
    ]);

    try {
      // Simulate opening Track Studio via shallow replaceState on E0.
      shallowUrl.replace("/project/5/track/10?studio=overview&session=812");
      expect(stack.current.url).toBe(
        "/project/5/track/10?studio=overview&session=812"
      );

      const onDismiss = mock(() => {});
      const view = render(<Probe open onDismiss={onDismiss} />);
      // Sentinel E1 was pushed on top of E0.
      expect(stack.index).toBe(2);
      expect(typeof shallowUrl.readState().dismiss).toBe("number");

      // Simulate switching tabs inside the drawer (shallow replace on E1).
      shallowUrl.replace("/project/5/track/10?studio=history&session=812");

      // Simulate clicking Close (✕): clears studio params on E1, then closes.
      shallowUrl.replace("/project/5/track/10");
      act(() => {
        view.rerender(<Probe open={false} onDismiss={onDismiss} />);
      });

      // Sentinel E1 was popped and E0 now holds the bare track URL (no ?studio=).
      expect(stack.index).toBe(1);
      expect(window.location.pathname + window.location.search).toBe(
        "/project/5/track/10"
      );
      expect(stack.entries[1]!.url).toBe("/project/5/track/10");
      expect(shallowUrl.readState()).toEqual({ entry: "e1" });
      expect(onDismiss).not.toHaveBeenCalled();

      // Pressing Back now leaves the track page to /track/all instead of reopening Studio.
      act(() => {
        window.history.back();
      });
      expect(stack.index).toBe(0);
      expect(window.location.pathname + window.location.search).toBe(
        "/project/5/track/all"
      );
    } finally {
      stack.restore();
    }
  });

  it("also leaves E0 bare when opened directly via URL with ?studio=overview and closed with ✕", () => {
    stubGlobal("CloseWatcher", undefined);
    window.location.href =
      "https://projammr.test/project/5/track/10?studio=overview";
    const stack = installHistoryStack([
      { url: "/project/5/track/all", state: { __NA: true } },
      {
        url: "/project/5/track/10?studio=overview",
        state: { __NA: true, __pj: { entry: "e1" } },
      },
    ]);

    try {
      const onDismiss = mock(() => {});
      const view = render(<Probe open onDismiss={onDismiss} />);
      expect(stack.index).toBe(2);

      // Closing clears ?studio=overview and closes the drawer.
      shallowUrl.replace("/project/5/track/10");
      act(() => {
        view.rerender(<Probe open={false} onDismiss={onDismiss} />);
      });

      expect(stack.index).toBe(1);
      expect(stack.entries[1]!.url).toBe("/project/5/track/10");
      expect(shallowUrl.readState()).toEqual({ entry: "e1" });

      // Pressing Back goes straight to /track/all.
      act(() => {
        window.history.back();
      });
      expect(stack.index).toBe(0);
      expect(window.location.pathname + window.location.search).toBe(
        "/project/5/track/all"
      );
    } finally {
      stack.restore();
    }
  });

  it("strips the sentinel in place without calling history.back when closing navigates to another pathname", () => {
    stubGlobal("CloseWatcher", undefined);
    window.location.href =
      "https://projammr.test/project/5/track/10?studio=overview";
    const stack = installHistoryStack([
      {
        url: "/project/5/track/10?studio=overview",
        state: { __NA: true, __pj: { entry: "e1" } },
      },
    ]);

    try {
      const onDismiss = mock(() => {});
      const view = render(<Probe open onDismiss={onDismiss} />);
      expect(stack.index).toBe(1);

      // Cross-pathname replace before unmount must NOT call history.back().
      shallowUrl.replace("/project/5/track/10/session/812?standalone=1");
      act(() => {
        view.rerender(<Probe open={false} onDismiss={onDismiss} />);
      });

      expect(stack.index).toBe(1);
      expect(window.location.pathname + window.location.search).toBe(
        "/project/5/track/10/session/812?standalone=1"
      );
      expect(shallowUrl.readState()).toEqual({ entry: "e1" });
    } finally {
      stack.restore();
    }
  });

  it("drains all sentinels when nested overlays close in the same commit with async history.back()", () => {
    stubGlobal("CloseWatcher", undefined);
    window.location.href = "https://projammr.test/page";
    const stack = installHistoryStack([
      { url: "/page", state: { __NA: true, __pj: { entry: "e1" } } },
    ]);

    // Make history.back() asynchronous like real browsers so simultaneous
    // cleanups observe the pre-pop history.state.
    const pendingBackCallbacks: Array<() => void> = [];
    const syncBack = window.history.back;
    window.history.back = () => {
      pendingBackCallbacks.push(() => syncBack());
    };
    const flushBack = () => {
      while (pendingBackCallbacks.length > 0) {
        const next = pendingBackCallbacks.shift()!;
        act(() => next());
      }
    };

    try {
      const dismissA = mock(() => {});
      const dismissB = mock(() => {});
      const view = render(
        <>
          <Probe open onDismiss={dismissA} />
          <Probe open onDismiss={dismissB} />
        </>
      );
      expect(stack.index).toBe(2);

      act(() => {
        view.rerender(
          <>
            <Probe open={false} onDismiss={dismissA} />
            <Probe open={false} onDismiss={dismissB} />
          </>
        );
      });
      flushBack();

      expect(stack.index).toBe(0);
      expect(shallowUrl.readState()).toEqual({ entry: "e1" });
      expect(dismissA).not.toHaveBeenCalled();
      expect(dismissB).not.toHaveBeenCalled();
    } finally {
      stack.restore();
    }
  });

  it("does not dismiss a newly opened overlay when an earlier programmatic history.back() settles asynchronously", () => {
    stubGlobal("CloseWatcher", undefined);
    window.location.href =
      "https://projammr.test/project/5/track/10?studio=overview";
    const stack = installHistoryStack([
      {
        url: "/project/5/track/10?studio=overview",
        state: { __NA: true, __pj: { entry: "e1" } },
      },
    ]);

    const pendingBackCallbacks: Array<() => void> = [];
    const syncBack = window.history.back;
    window.history.back = () => {
      pendingBackCallbacks.push(() => syncBack());
    };

    try {
      const dismissA = mock(() => {});
      const dismissC = mock(() => {});
      const view = render(
        <>
          <Probe open onDismiss={dismissA} />
          <Probe open={false} onDismiss={dismissC} />
        </>
      );
      expect(stack.index).toBe(1);

      // Close A (clearing ?studio= so pendingReplaceUrl is queued with async history.back()),
      // then immediately open C before A's popstate arrives.
      shallowUrl.replace("/project/5/track/10");
      act(() => {
        view.rerender(
          <>
            <Probe open={false} onDismiss={dismissA} />
            <Probe open onDismiss={dismissC} />
          </>
        );
      });

      // Now flush A's in-flight popstate: C must NOT be dismissed, A's sentinel
      // must not be orphaned (stack.index === 1), and E0 must receive the
      // cleared base URL before C's deferred sentinel is pushed.
      while (pendingBackCallbacks.length > 0) {
        const next = pendingBackCallbacks.shift()!;
        act(() => next());
      }

      expect(dismissC).not.toHaveBeenCalled();
      expect(stack.index).toBe(1);
      expect(stack.entries[0]!.url).toBe("/project/5/track/10");

      // A genuine user Back press afterwards dismisses C cleanly and lands on
      // E0 with the cleared base URL (no extra Back tap eaten by an orphan).
      act(() => syncBack());
      expect(dismissC).toHaveBeenCalledTimes(1);
      expect(stack.index).toBe(0);
      expect(stack.current.url).toBe("/project/5/track/10");
      expect(shallowUrl.readState()).toEqual({ entry: "e1" });

      // Opening and closing an overlay before an in-flight pop settles skips
      // pushing/popping its sentinel and still leaves E0 clean.
      act(() => {
        view.rerender(
          <>
            <Probe open onDismiss={dismissA} />
            <Probe open={false} onDismiss={dismissC} />
          </>
        );
      });
      expect(stack.index).toBe(1);
      act(() => {
        view.rerender(
          <>
            <Probe open={false} onDismiss={dismissA} />
            <Probe open onDismiss={dismissC} />
          </>
        );
      });
      act(() => {
        view.rerender(
          <>
            <Probe open={false} onDismiss={dismissA} />
            <Probe open={false} onDismiss={dismissC} />
          </>
        );
      });
      while (pendingBackCallbacks.length > 0) {
        const next = pendingBackCallbacks.shift()!;
        act(() => next());
      }
      expect(stack.index).toBe(0);
      expect(shallowUrl.readState()).toEqual({ entry: "e1" });
    } finally {
      stack.restore();
    }
  });
});
