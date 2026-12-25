import { ScrollRoot } from "@workspace/ui/components/layout/scroll-root";
import {
  recallForEntry,
  rememberForEntry,
  resetScrollRestorationCache,
  SCROLL_CACHE_MAX_ENTRIES,
} from "@workspace/ui/hooks/use-scroll-restoration";
import { shallowUrl } from "@workspace/ui/lib/shallow-url";
import { stubGlobal, unstubAllGlobals } from "@workspace/test/globals";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, jest } from "bun:test";

const page = { scrollHeight: 2000, clientHeight: 800 };
const offsets = new WeakMap<HTMLElement, number>();
const measured = {
  scrollTop: Object.getOwnPropertyDescriptor(Element.prototype, "scrollTop"),
  scrollHeight: Object.getOwnPropertyDescriptor(
    Element.prototype,
    "scrollHeight"
  ),
  clientHeight: Object.getOwnPropertyDescriptor(
    Element.prototype,
    "clientHeight"
  ),
};

Object.defineProperties(Element.prototype, {
  scrollHeight: { configurable: true, get: () => page.scrollHeight },
  clientHeight: { configurable: true, get: () => page.clientHeight },
  scrollTop: {
    configurable: true,
    get(this: HTMLElement) {
      return offsets.get(this) ?? 0;
    },
    set(this: HTMLElement, value: number) {
      const furthest = Math.max(0, page.scrollHeight - page.clientHeight);
      offsets.set(this, Math.max(0, Math.min(value, furthest)));
    },
  },
});

const watchers: ResizeObserverCallback[] = [];

globalThis.ResizeObserver = class {
  constructor(private readonly callback: ResizeObserverCallback) {}
  observe() {
    watchers.push(this.callback);
  }
  unobserve() {}
  disconnect() {
    watchers.splice(watchers.indexOf(this.callback), 1);
  }
} as unknown as typeof ResizeObserver;

function growTo(scrollHeight: number) {
  page.scrollHeight = scrollHeight;
  for (const report of [...watchers]) {
    report([], null as unknown as ResizeObserver);
  }
}

afterEach(() => {
  cleanup();
  watchers.length = 0;
  sessionStorage.clear();
  resetScrollRestorationCache();
  window.history.replaceState(null, "", "/");
  unstubAllGlobals();
  page.scrollHeight = 2000;
  page.clientHeight = 800;
});

process.on("exit", () => {
  for (const [name, descriptor] of Object.entries(measured)) {
    if (descriptor) Object.defineProperty(Element.prototype, name, descriptor);
  }
});

const frame = () =>
  new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

function mount(routeKey?: string) {
  const { container } = render(
    <ScrollRoot routeKey={routeKey}>
      <div>{"the page"}</div>
    </ScrollRoot>
  );
  return container.firstElementChild as HTMLElement;
}

function mountPanes() {
  const { container } = render(
    <>
      <ScrollRoot pane="notes">
        <div>{"the list"}</div>
      </ScrollRoot>
      <ScrollRoot pane="note">
        <div>{"the note"}</div>
      </ScrollRoot>
    </>
  );
  return [...container.children] as HTMLElement[];
}

async function scrollTo(el: HTMLElement, top: number) {
  el.scrollTop = top;
  el.dispatchEvent(new Event("scroll"));
  await frame();
  return el;
}

const stamp = () => shallowUrl.readState().entry;

describe("useScrollRestoration", () => {
  it("restores saved offset on revisit, does not restore a fresh forward entry, and survives Next state replacement", async () => {
    const origReplace = window.history.replaceState.bind(window.history);
    // Simulate Next's patched replaceState that preserves Next internal keys
    // when callers pass app-only state without `__NA`/`_N`.
    window.history.replaceState = (
      data: unknown,
      unused: string,
      url?: string | URL | null
    ) => {
      const record =
        data && typeof data === "object"
          ? (data as Record<string, unknown>)
          : null;
      if (record?.__NA || record?._N) {
        return origReplace(data, unused, url);
      }
      const current = (window.history.state ?? {}) as Record<string, unknown>;
      const merged: Record<string, unknown> = record ? { ...record } : {};
      if (current.__NA) merged.__NA = current.__NA;
      return origReplace(merged, unused, url);
    };

    try {
      const el = await scrollTo(mount(), 500);
      const original = stamp();
      expect(typeof original).toBe("string");

      // Next replaces history.state with its own internal state, dropping `__pj`.
      window.history.replaceState({ __NA: true }, "");
      await scrollTo(el, 520);
      expect(stamp()).toBe(original);
      expect((window.history.state as { __NA?: boolean }).__NA).toBe(true);
      cleanup();
      expect(mount().scrollTop).toBe(520);
      cleanup();

      window.history.replaceState(null, "");
      expect(mount().scrollTop).toBe(0);
    } finally {
      window.history.replaceState = origReplace;
    }
  });

  it("retries restoration as streamed content grows and stops after user gesture", async () => {
    await scrollTo(mount(), 500);
    cleanup();

    page.scrollHeight = 900;
    const el = mount();
    expect(el.scrollTop).toBe(100);
    growTo(2000);
    expect(el.scrollTop).toBe(500);
    cleanup();

    page.scrollHeight = 900;
    const el2 = mount();
    window.dispatchEvent(new Event("touchstart"));
    growTo(2000);
    expect(el2.scrollTop).toBe(100);
  });

  it("tracks separate offsets per named pane", async () => {
    const [list, note] = mountPanes();
    await scrollTo(list!, 300);
    await scrollTo(note!, 700);
    cleanup();

    expect(mountPanes().map((el) => el.scrollTop)).toEqual([300, 700]);
  });

  it("prefers the Navigation API entry key when available", async () => {
    const entry = { key: "k1" };
    stubGlobal("navigation", { currentEntry: entry });

    await scrollTo(mount(), 500);
    expect(stamp()).toBeUndefined();
    cleanup();

    entry.key = "k2";
    expect(mount().scrollTop).toBe(0);
    cleanup();

    entry.key = "k1";
    expect(mount().scrollTop).toBe(500);
  });

  it("carries the offset to an entry added without leaving the page, and keeps it there", async () => {
    const entries = { key: "list" };
    const listeners = new Set<() => void>();
    stubGlobal("navigation", {
      get currentEntry() {
        return entries;
      },
      addEventListener: (_: string, listener: () => void) =>
        listeners.add(listener),
      removeEventListener: (_: string, listener: () => void) =>
        listeners.delete(listener),
    });
    // happy-dom starts on about:blank, where history writes are ignored.
    const { happyDOM } = window as unknown as {
      happyDOM: { setURL(url: string): void };
    };
    const start = window.location.href;
    const standOn = (key: string, url: string) => {
      happyDOM.setURL(`http://localhost${url}`);
      entries.key = key;
      for (const listener of [...listeners]) listener();
    };
    standOn("list", "/tracks");

    const list = await scrollTo(mount(), 400);
    rememberForEntry("pages", 3);
    standOn("panel", "/tracks?peek=5");
    // The page it goes on to is not the list's to write to.
    standOn("track", "/track/5");
    list.dispatchEvent(new Event("scroll"));
    await frame();
    cleanup();
    expect(mount().scrollTop).toBe(0);
    cleanup();

    standOn("panel", "/tracks?peek=5");
    expect(recallForEntry("pages")).toBe(3);
    const back = mount();
    expect(back.scrollTop).toBe(400);
    await scrollTo(back, 600);
    cleanup();

    standOn("list", "/tracks");
    expect(mount().scrollTop).toBe(400);
    happyDOM.setURL(start);
  });

  it("observes real flow content children instead of a decorative aria-hidden wash child", async () => {
    const observedElements: Element[] = [];
    const OriginalRO = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class {
      constructor(private readonly callback: ResizeObserverCallback) {}
      observe(target: Element) {
        observedElements.push(target);
        watchers.push(this.callback);
      }
      unobserve() {}
      disconnect() {
        watchers.splice(watchers.indexOf(this.callback), 1);
      }
    } as unknown as typeof ResizeObserver;

    try {
      await scrollTo(mount(), 500);
      cleanup();

      page.scrollHeight = 900;
      const { container } = render(
        <ScrollRoot>
          <div className="wash" aria-hidden="true" />
          <section data-testid="body">Streamed body</section>
        </ScrollRoot>
      );
      const rootEl = container.firstElementChild as HTMLElement;
      expect(rootEl.getAttribute("data-scroll-root")).toBe("main");
      expect(observedElements.some((el) => el.classList.contains("wash"))).toBe(
        false
      );
      expect(
        observedElements.some((el) => el.getAttribute("data-testid") === "body")
      ).toBe(true);

      growTo(2000);
      expect(rootEl.scrollTop).toBe(500);
    } finally {
      globalThis.ResizeObserver = OriginalRO;
    }
  });

  it("resets and restores scroll across route changes in a persistent layout ScrollRoot via routeKey", async () => {
    window.location.href = "https://projammr.test/notes/1";
    const entry1State = { __pj: { entry: "note-1" } };
    const entry2State = { __pj: { entry: "note-2" } };
    window.history.replaceState(entry1State, "", "/notes/1");
    const { container, rerender } = render(
      <ScrollRoot routeKey="/notes/1">
        <div>{"the page"}</div>
      </ScrollRoot>
    );
    const el = container.firstElementChild as HTMLElement;
    await scrollTo(el, 420);

    // Navigate to /notes/2 without unmounting ScrollRoot.
    window.history.pushState(entry2State, "", "/notes/2");
    rerender(
      <ScrollRoot routeKey="/notes/2">
        <div>{"the page"}</div>
      </ScrollRoot>
    );
    expect(el.scrollTop).toBe(0);
    await scrollTo(el, 150);

    // Navigate back to /notes/1: restores 420.
    window.history.replaceState(entry1State, "", "/notes/1");
    rerender(
      <ScrollRoot routeKey="/notes/1">
        <div>{"the page"}</div>
      </ScrollRoot>
    );
    expect(el.scrollTop).toBe(420);
  });

  it("never globally monkey-patches window.history.pushState or replaceState", () => {
    const basePush = window.history.pushState;
    const baseReplace = window.history.replaceState;

    mount();
    expect(window.history.pushState).toBe(basePush);
    expect(window.history.replaceState).toBe(baseReplace);

    cleanup();
    expect(window.history.pushState).toBe(basePush);
    expect(window.history.replaceState).toBe(baseReplace);
  });

  it("does not write sessionStorage on every scroll frame and flushes on throttle, pagehide, and visibilitychange", () => {
    const store = new Map<string, string>();
    let writes = 0;
    stubGlobal("sessionStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        writes += 1;
        store.set(k, v);
      },
      removeItem: (k: string) => store.delete(k),
      clear: () => store.clear(),
    });
    const rafQueue: FrameRequestCallback[] = [];
    stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
    stubGlobal("cancelAnimationFrame", () => {
      rafQueue.length = 0;
    });
    const flushRaf = () => {
      const pending = rafQueue.splice(0);
      for (const cb of pending) cb(0);
    };
    jest.useFakeTimers();
    try {
      const el = mount();
      // Multiple rAF scroll frames update memory without serialising on each frame.
      for (const top of [100, 200, 300]) {
        el.scrollTop = top;
        el.dispatchEvent(new Event("scroll"));
        flushRaf();
      }
      expect(writes).toBe(0);

      // pagehide flushes immediately to sessionStorage.
      act(() => {
        window.dispatchEvent(new Event("pagehide"));
      });
      expect(writes).toBe(1);
      const saved = JSON.parse(store.get("pj:scroll") ?? "{}");
      expect(saved[stamp()!]).toBe(300);

      // visibilitychange -> hidden also flushes.
      el.scrollTop = 450;
      el.dispatchEvent(new Event("scroll"));
      flushRaf();
      expect(writes).toBe(1);
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => "hidden",
      });
      try {
        act(() => {
          document.dispatchEvent(new Event("visibilitychange"));
        });
      } finally {
        Object.defineProperty(document, "visibilityState", {
          configurable: true,
          get: () => "visible",
        });
      }
      expect(writes).toBe(2);
      const savedAfterHide = JSON.parse(store.get("pj:scroll") ?? "{}");
      expect(savedAfterHide[stamp()!]).toBe(450);

      // Throttled timer flushes without needing pagehide/visibilitychange.
      el.scrollTop = 600;
      el.dispatchEvent(new Event("scroll"));
      flushRaf();
      expect(writes).toBe(2);
      jest.advanceTimersByTime(250);
      expect(writes).toBe(3);
      const savedAfterThrottle = JSON.parse(store.get("pj:scroll") ?? "{}");
      expect(savedAfterThrottle[stamp()!]).toBe(600);
    } finally {
      jest.useRealTimers();
    }
  });

  it("prunes stored offsets to the LRU cap", async () => {
    const entry = { key: "k0" };
    stubGlobal("navigation", { currentEntry: entry });

    const total = SCROLL_CACHE_MAX_ENTRIES + 12;
    for (let i = 0; i < total; i++) {
      entry.key = `k${i}`;
      const el = mount(`/route/${i}`);
      await scrollTo(el, 100 + i);
      if (i === total - 1) {
        window.dispatchEvent(new Event("pagehide"));
      }
      cleanup();
    }

    const stored = JSON.parse(sessionStorage.getItem("pj:scroll") ?? "{}");
    const keys = Object.keys(stored);
    expect(keys).toHaveLength(SCROLL_CACHE_MAX_ENTRIES);
    // Oldest entries were evicted; most recent entry survived.
    expect(stored.k0).toBeUndefined();
    expect(stored[`k${total - 1}`]).toBe(100 + total - 1);
  });

  it("handles QuotaExceededError from sessionStorage.setItem without throwing", async () => {
    stubGlobal("sessionStorage", {
      getItem: () => null,
      setItem: () => {
        throw new DOMException("QuotaExceededError", "QuotaExceededError");
      },
      removeItem: () => {},
      clear: () => {},
    });

    const el = await scrollTo(mount(), 320);
    expect(() => {
      window.dispatchEvent(new Event("pagehide"));
    }).not.toThrow();
    // In-memory cache still restores offsets within the same tab session.
    cleanup();
    expect(mount().scrollTop).toBe(320);
    expect(el).toBeTruthy();
  });

  it("falls back when crypto.randomUUID is unavailable in non-secure HTTP contexts", async () => {
    stubGlobal("crypto", {
      getRandomValues: (arr: Uint8Array) => {
        for (let i = 0; i < arr.length; i++) arr[i] = i + 1;
        return arr;
      },
    });

    const el = await scrollTo(mount(), 240);
    const firstStamp = stamp();
    expect(typeof firstStamp).toBe("string");
    expect(firstStamp!.length).toBeGreaterThan(0);

    cleanup();
    expect(mount().scrollTop).toBe(240);
    expect(el).toBeTruthy();

    // Also survives when crypto is completely absent.
    cleanup();
    window.history.replaceState(null, "", "/no-crypto");
    stubGlobal("crypto", undefined);
    const second = mount("/no-crypto");
    expect(typeof stamp()).toBe("string");
    expect(stamp()!.length).toBeGreaterThan(0);
    expect(second).toBeTruthy();
  });

  it("cancels pending restoration in capture phase even when a descendant stops wheel propagation", async () => {
    await scrollTo(mount(), 500);
    cleanup();

    page.scrollHeight = 900;
    const { container } = render(
      <ScrollRoot>
        <div data-testid="wrapper">
          <div data-testid="inner">{"canvas"}</div>
        </div>
      </ScrollRoot>
    );
    const root = container.firstElementChild as HTMLElement;
    const wrapper = container.querySelector<HTMLElement>(
      '[data-testid="wrapper"]'
    )!;
    const inner = container.querySelector<HTMLElement>(
      '[data-testid="inner"]'
    )!;
    expect(root.scrollTop).toBe(100);

    wrapper.addEventListener("wheel", (event) => event.stopPropagation(), {
      capture: true,
      passive: true,
    });

    inner.dispatchEvent(
      new WheelEvent("wheel", { deltaY: 120, bubbles: true, cancelable: true })
    );
    growTo(2000);
    expect(root.scrollTop).toBe(100);
  });
});
