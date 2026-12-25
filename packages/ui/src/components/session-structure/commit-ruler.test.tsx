import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import type { LogCommit } from "@workspace/ui/lib/commit-log";
import type { Compare } from "@workspace/ui/lib/commit-ruler";
import { defaultFormatters } from "@workspace/ui/lib/formatters";
import { CommitRuler } from "./commit-ruler";

const origRaf = globalThis.requestAnimationFrame;
const origCancelRaf = globalThis.cancelAnimationFrame;

afterEach(() => {
  globalThis.requestAnimationFrame = origRaf;
  globalThis.cancelAnimationFrame = origCancelRaf;
  cleanup();
});

const T0 = Date.UTC(2026, 5, 1);
const HOUR = 3_600_000;
const iso = (hours: number) => new Date(T0 + hours * HOUR).toISOString();
const format = defaultFormatters("UTC");
const asOf = new Date(T0 + 200 * HOUR);

const commit = (
  id: number,
  hours: number,
  saveId: number,
  over: Partial<LogCommit> = {}
): LogCommit => ({
  id,
  hash: `${id}`.padEnd(64, "a"),
  shortId: `${id}`.padEnd(8, "a"),
  message: `commit ${id}`,
  kind: "user",
  branch: "main",
  committedAt: iso(hours),
  machineName: "studio",
  authorName: "Alex",
  saveId,
  baselineSaveId: null,
  chips: [],
  chipsKnown: true,
  saves: [],
  samplesReferenced: 0,
  samplesHeld: 0,
  timeInSet: null,
  ...over,
});

const COMMITS = [
  commit(12, 100, 4, { baselineSaveId: 3, kind: "checkpoint" }),
  commit(11, 20, 3, { baselineSaveId: 1, machineName: "laptop" }),
  commit(10, 0, 1),
];
const SAVES = [
  { id: 1, fileUpdatedAt: iso(0), machineName: "studio" },
  { id: 3, fileUpdatedAt: iso(20), machineName: "laptop" },
  { id: 4, fileUpdatedAt: iso(100), machineName: "studio" },
];

function setup(marked?: { from?: number | null; to?: number | null }) {
  const log = {
    revealed: [] as string[],
    compares: [] as Compare[],
    cleared: 0,
  };
  render(
    <CommitRuler
      commits={COMMITS}
      saves={SAVES}
      marked={marked}
      format={format}
      asOf={asOf}
      onReveal={(id) => log.revealed.push(id)}
      onCompare={(c) => log.compares.push(c)}
      onClear={() => (log.cleared += 1)}
    />
  );
  const mark = (key: string) =>
    document.querySelector(`[data-state="${key}"]`) as HTMLButtonElement;
  return { log, mark, toolbar: screen.getByRole("toolbar") };
}

describe("CommitRuler", () => {
  it("renders per-machine lanes, commit buttons, non-interactive save ticks, marked endpoints, and null when empty", () => {
    const { mark, toolbar } = setup({ from: 1, to: 3 });
    expect(screen.getByText("studio")).toBeTruthy();
    expect(screen.getByText("laptop")).toBeTruthy();
    expect(mark("save:3").tagName).toBe("SPAN");
    expect(mark("save:3").getAttribute("aria-hidden")).toBe("true");
    expect(screen.getAllByRole("button")).toHaveLength(COMMITS.length);
    expect(mark("commit:10").dataset.marked).toBe("from");
    expect(mark("commit:11").dataset.marked).toBe("to");
    expect(
      document.getElementById(toolbar.getAttribute("aria-describedby") ?? "")
        ?.textContent
    ).toContain("Enter sets From, then To");
    cleanup();

    const { container } = render(
      <CommitRuler
        commits={[]}
        saves={[]}
        asOf={asOf}
        onReveal={() => {}}
        onCompare={() => {}}
        onClear={() => {}}
      />
    );
    expect(container.firstChild).toBeNull();
  });

  it("reveals on click, compares on shift-click, and supports mobile two-tap compare", () => {
    const { mark, log } = setup();
    fireEvent.click(mark("commit:11"));
    expect(log.revealed).toEqual(["commit-11"]);
    expect(log.compares).toEqual([]);

    fireEvent.click(mark("commit:12"));
    fireEvent.click(mark("commit:10"), { shiftKey: true });
    expect(log.compares).toEqual([{ fromId: 1, toId: 4 }]);

    log.compares.length = 0;
    fireEvent.pointerDown(mark("commit:12"), { pointerType: "touch" });
    fireEvent.click(mark("commit:12"));
    expect(log.compares).toEqual([]);
    fireEvent.pointerDown(mark("commit:10"), { pointerType: "touch" });
    fireEvent.click(mark("commit:10"));
    expect(log.compares).toEqual([{ fromId: 1, toId: 4 }]);
  });

  it("supports keyboard roving tabindex, Enter-to-compare, and Escape-to-clear", () => {
    const { mark, log, toolbar } = setup();
    expect(mark("commit:12").tabIndex).toBe(0);
    expect(mark("commit:10").tabIndex).toBe(-1);

    mark("commit:12").focus();
    fireEvent.keyDown(toolbar, { key: "ArrowLeft" });
    expect(document.activeElement).toBe(mark("commit:11"));
    fireEvent.keyDown(toolbar, { key: "Enter" });
    expect(log.compares).toEqual([]);

    fireEvent.keyDown(toolbar, { key: "Home" });
    expect(document.activeElement).toBe(mark("commit:10"));
    fireEvent.keyDown(toolbar, { key: "Enter" });
    expect(log.compares).toEqual([{ fromId: 1, toId: 3 }]);

    fireEvent.keyDown(toolbar, { key: "Escape" });
    expect(log.cleared).toBe(1);
  });

  it("clears stale anchor state when commits change", () => {
    const { rerender } = render(
      <CommitRuler
        commits={COMMITS}
        saves={SAVES}
        format={format}
        asOf={asOf}
        onReveal={() => {}}
        onCompare={() => {}}
        onClear={() => {}}
      />
    );

    const mark12 = document.querySelector(
      '[data-state="commit:12"]'
    ) as HTMLButtonElement;
    fireEvent.click(mark12);
    expect(mark12.getAttribute("aria-pressed")).toBe("true");

    // Switching to another branch's commits removes commit 12; switching back
    // must not restore a stale anchor on commit 12.
    const otherCommits = [commit(99, 50, 99, { branch: "alt" })];
    rerender(
      <CommitRuler
        commits={otherCommits}
        saves={[{ id: 99, fileUpdatedAt: iso(50), machineName: "studio" }]}
        format={format}
        asOf={asOf}
        onReveal={() => {}}
        onCompare={() => {}}
        onClear={() => {}}
      />
    );
    rerender(
      <CommitRuler
        commits={COMMITS}
        saves={SAVES}
        format={format}
        asOf={asOf}
        onReveal={() => {}}
        onCompare={() => {}}
        onClear={() => {}}
      />
    );
    const mark12Again = document.querySelector(
      '[data-state="commit:12"]'
    ) as HTMLButtonElement;
    expect(mark12Again.getAttribute("aria-pressed")).toBe("false");
  });

  it("sizes interactive marks to 24px on fine pointers and 44px on coarse pointers while preserving z-index priority", () => {
    const { mark } = setup();
    const userCommit = mark("commit:10");
    const checkpoint = mark("commit:12");

    expect(userCommit.className).toContain("size-6");
    expect(userCommit.className).toContain("coarse:size-11");
    expect(userCommit.className).not.toContain("fine:size-3");
    expect(userCommit.className).toContain("z-20");

    expect(checkpoint.className).toContain("size-6");
    expect(checkpoint.className).toContain("coarse:size-11");
    expect(checkpoint.className).toContain("z-10");
  });

  it("caches getBoundingClientRect once on pointerdown, coalesces brush updates via rAF, and commits compare on pointerup", () => {
    const rafQueue = new Map<number, FrameRequestCallback>();
    let nextId = 1;
    const cancelSpy = mock((id: number) => {
      rafQueue.delete(id);
    });
    globalThis.requestAnimationFrame = mock((cb: FrameRequestCallback) => {
      const id = nextId++;
      rafQueue.set(id, cb);
      return id;
    });
    globalThis.cancelAnimationFrame = cancelSpy;

    const flushRaf = () => {
      const callbacks = [...rafQueue.values()];
      rafQueue.clear();
      for (const cb of callbacks) cb(16);
    };

    const { log, toolbar } = setup();
    const brush = toolbar.querySelector(
      '[data-slot="commit-ruler-brush"]'
    ) as HTMLElement;
    const track = brush.parentElement as HTMLDivElement;

    const getRectSpy = mock(
      () =>
        ({
          left: 0,
          width: 200,
          top: 0,
          height: 56,
          right: 200,
          bottom: 56,
          x: 0,
          y: 0,
          toJSON: () => ({}),
        }) as DOMRect
    );
    const setCaptureSpy = mock();
    const releaseCaptureSpy = mock();
    track.getBoundingClientRect = getRectSpy;
    track.setPointerCapture = setCaptureSpy;
    track.releasePointerCapture = releaseCaptureSpy;

    expect(brush.style.display).toBe("none");

    fireEvent.pointerDown(track, { button: 0, pointerId: 1, clientX: 0 });
    expect(getRectSpy).toHaveBeenCalledTimes(1);

    // Below 6px drag threshold: no capture, no brush rAF.
    fireEvent.pointerMove(track, { pointerId: 1, clientX: 4 });
    expect(setCaptureSpy).not.toHaveBeenCalled();
    expect(rafQueue.size).toBe(0);
    expect(brush.style.display).toBe("none");

    // Multiple raw moves past threshold coalesce into one rAF and zero extra rect reads.
    fireEvent.pointerMove(track, { pointerId: 1, clientX: 30 });
    fireEvent.pointerMove(track, { pointerId: 1, clientX: 70 });
    fireEvent.pointerMove(track, { pointerId: 1, clientX: 120 });
    expect(setCaptureSpy).toHaveBeenCalledTimes(1);
    expect(getRectSpy).toHaveBeenCalledTimes(1);
    expect(rafQueue.size).toBe(1);
    expect(brush.style.display).toBe("none");

    flushRaf();
    expect(brush.style.display).toBe("block");
    expect(brush.style.left).toBe("0%");
    expect(brush.style.width).toBe("60%");

    fireEvent.pointerUp(track, { pointerId: 1, clientX: 120 });
    expect(getRectSpy).toHaveBeenCalledTimes(1);
    expect(releaseCaptureSpy).toHaveBeenCalledTimes(1);
    expect(brush.style.display).toBe("none");
    expect(log.compares).toEqual([{ fromId: 1, toId: 4 }]);
  });

  it("cancels pending brush rAF on pointercancel, Escape, and unmount", () => {
    const rafQueue = new Map<number, FrameRequestCallback>();
    let nextId = 1;
    const cancelSpy = mock((id: number) => {
      rafQueue.delete(id);
    });
    globalThis.requestAnimationFrame = mock((cb: FrameRequestCallback) => {
      const id = nextId++;
      rafQueue.set(id, cb);
      return id;
    });
    globalThis.cancelAnimationFrame = cancelSpy;

    const log = { compares: [] as Compare[], cleared: 0 };
    const { unmount } = render(
      <CommitRuler
        commits={COMMITS}
        saves={SAVES}
        format={format}
        asOf={asOf}
        onReveal={() => {}}
        onCompare={(c) => log.compares.push(c)}
        onClear={() => (log.cleared += 1)}
      />
    );
    const toolbar = screen.getByRole("toolbar");
    const brush = toolbar.querySelector(
      '[data-slot="commit-ruler-brush"]'
    ) as HTMLElement;
    const track = brush.parentElement as HTMLDivElement;

    track.getBoundingClientRect = () =>
      ({
        left: 0,
        width: 200,
        top: 0,
        height: 56,
        right: 200,
        bottom: 56,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect;
    track.setPointerCapture = mock();
    track.releasePointerCapture = mock();

    // pointercancel cancels pending rAF without comparing.
    fireEvent.pointerDown(track, { button: 0, pointerId: 1, clientX: 0 });
    fireEvent.pointerMove(track, { pointerId: 1, clientX: 80 });
    expect(rafQueue.size).toBe(1);
    fireEvent.pointerCancel(track, { pointerId: 1 });
    expect(cancelSpy).toHaveBeenCalledTimes(1);
    expect(rafQueue.size).toBe(0);
    expect(brush.style.display).toBe("none");
    expect(log.compares).toEqual([]);

    // Escape cancels pending rAF and clears.
    fireEvent.pointerDown(track, { button: 0, pointerId: 2, clientX: 0 });
    fireEvent.pointerMove(track, { pointerId: 2, clientX: 80 });
    expect(rafQueue.size).toBe(1);
    fireEvent.keyDown(toolbar, { key: "Escape" });
    expect(cancelSpy).toHaveBeenCalledTimes(2);
    expect(rafQueue.size).toBe(0);
    expect(brush.style.display).toBe("none");
    expect(log.cleared).toBe(1);

    // Unmount cancels pending rAF.
    fireEvent.pointerDown(track, { button: 0, pointerId: 3, clientX: 0 });
    fireEvent.pointerMove(track, { pointerId: 3, clientX: 80 });
    expect(rafQueue.size).toBe(1);
    unmount();
    expect(cancelSpy).toHaveBeenCalledTimes(3);
    expect(rafQueue.size).toBe(0);
  });
});
