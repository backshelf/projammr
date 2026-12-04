import { ScrollRoot } from "@workspace/ui/components/layout/scroll-root";
import { stubGlobal, unstubAllGlobals } from "@workspace/test/globals";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";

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
  window.history.replaceState({}, "");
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

function mount() {
  const { container } = render(
    <ScrollRoot>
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

const stamp = () => (window.history.state as Record<string, unknown>).__pjEntry;

describe("useScrollRestoration", () => {
  it("restores saved offset on revisit, does not restore a fresh forward entry, and survives Next state replacement", async () => {
    const el = await scrollTo(mount(), 500);
    const original = stamp();
    expect(typeof original).toBe("string");

    window.history.replaceState({ __NA: true }, "");
    await scrollTo(el, 520);
    expect(stamp()).toBe(original);
    expect((window.history.state as { __NA?: boolean }).__NA).toBe(true);
    cleanup();
    expect(mount().scrollTop).toBe(520);
    cleanup();

    window.history.replaceState({}, "");
    expect(mount().scrollTop).toBe(0);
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

  it("resets and restores scroll across route changes in a persistent layout ScrollRoot", async () => {
    window.location.href = "https://projammr.test/notes/1";
    const entry1State = { __pjEntry: "note-1" };
    const entry2State = { __pjEntry: "note-2" };
    window.history.replaceState(entry1State, "", "/notes/1");
    const el = mount();
    await scrollTo(el, 420);

    // Navigate to /notes/2 without unmounting ScrollRoot.
    act(() => {
      window.history.pushState(entry2State, "", "/notes/2");
    });
    expect(el.scrollTop).toBe(0);
    await scrollTo(el, 150);

    // Navigate back to /notes/1: restores 420.
    act(() => {
      window.history.replaceState(entry1State, "", "/notes/1");
      window.dispatchEvent(
        new PopStateEvent("popstate", { state: entry1State })
      );
    });
    expect(el.scrollTop).toBe(420);
  });

  it("does not clobber an outer router's history wrappers on unmount", () => {
    const basePush = window.history.pushState;
    const baseReplace = window.history.replaceState;
    let routerSawReplace = 0;

    try {
      // Child ScrollRoot mounts first (bottom-up passive effects before AppRouter).
      mount();

      // Outer router (e.g. Next.js AppRouter) wraps history methods on top.
      const prevReplace = window.history.replaceState;
      const outerReplace: typeof window.history.replaceState = function (
        this: History,
        ...args
      ) {
        routerSawReplace += 1;
        return prevReplace.apply(this, args);
      };
      window.history.replaceState = outerReplace;

      // Navigating to another page unmounts the old ScrollRoot.
      cleanup();

      // The outer router's wrapper must still be installed and receive calls.
      expect(window.history.replaceState).toBe(outerReplace);
      window.history.replaceState(
        null,
        "",
        "/project/5/track/10?studio=overview"
      );
      expect(routerSawReplace).toBe(1);

      // Re-mounting a ScrollRoot must not stack another wrapper on top.
      mount();
      expect(window.history.replaceState).toBe(outerReplace);

      // Once the outer router unwraps, ScrollRoot restores the original method.
      window.history.replaceState = prevReplace;
      cleanup();
      expect(window.history.replaceState).toBe(baseReplace);
    } finally {
      window.history.pushState = basePush;
      window.history.replaceState = baseReplace;
    }
  });
});
