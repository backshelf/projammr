import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import type { Theme } from "@workspace/settings/appearance";
import { stubGlobal, unstubAllGlobals } from "@workspace/test/globals";
import { PAPER_DARK, PAPER_LIGHT } from "@workspace/ui/lib/brand-colours";
import { Suspense, use } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { THEME_STORAGE_KEY } from "@/lib/theme/script";
import { stubColorScheme } from "@/lib/theme/test-support";

let saved: Theme = "system";
let userId: string | null = "member-1";
const write = mock<(patch: Record<string, unknown>) => Promise<unknown>>(() =>
  Promise.resolve({})
);
const toastRefusedWrite = mock<(failure: unknown) => void>(() => {});

const savedStub = () => saved;
const userIdStub = () => userId;
const writeStub = () => write;
mock.module("@/lib/settings/provider", () => ({
  useSetting: savedStub,
  useSettingsUserId: userIdStub,
  useUserSettingsWrite: writeStub,
}));
mock.module("@/lib/settings/refusal", () => ({ toastRefusedWrite }));

const { AppThemeProvider, useTheme } = await import("./AppThemeProvider");

type ThemeState = ReturnType<typeof useTheme>;

const root = document.documentElement;

function themeClasses() {
  return [...root.classList].filter((name) => /^(light|dark)$/.test(name));
}

function renderTheme({ bindThemeHotkey = false } = {}) {
  const state: { current?: ThemeState } = {};
  function Probe() {
    state.current = useTheme();
    return null;
  }
  const view = render(
    <AppThemeProvider bindThemeHotkey={bindThemeHotkey}>
      <Probe />
    </AppThemeProvider>
  );
  return {
    ...view,
    get theme() {
      if (!state.current) throw new Error("not rendered");
      return state.current;
    },
  };
}

let store: Map<string, string>;

beforeEach(() => {
  saved = "system";
  userId = "member-1";
  stubColorScheme(false);
  store = new Map();
  stubGlobal("localStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
  });
});

afterEach(() => {
  cleanup();
  root.classList.remove("light", "dark");
  for (const meta of document.querySelectorAll('meta[name="theme-color"]')) {
    meta.remove();
  }
  write.mockClear();
  toastRefusedWrite.mockClear();
  unstubAllGlobals();
});

describe("AppThemeProvider's class on <html>", () => {
  it("applies explicit light or dark themes regardless of OS preference", () => {
    stubColorScheme(true);
    saved = "light";
    const lightView = renderTheme();
    expect(themeClasses()).toEqual(["light"]);
    expect(lightView.theme.resolvedTheme).toBe("light");
    lightView.unmount();

    stubColorScheme(false);
    saved = "dark";
    const darkView = renderTheme();
    expect(themeClasses()).toEqual(["dark"]);
    expect(darkView.theme.resolvedTheme).toBe("dark");
  });

  it("follows the OS for a system theme, as it changes", () => {
    const scheme = stubColorScheme(true);
    const view = renderTheme();
    expect(themeClasses()).toEqual(["dark"]);
    expect(view.theme).toMatchObject({
      theme: "system",
      resolvedTheme: "dark",
    });

    act(() => scheme.setDark(false));
    expect(themeClasses()).toEqual(["light"]);
    expect(view.theme.resolvedTheme).toBe("light");
    expect(
      document
        .querySelector('meta[name="theme-color"]')
        ?.getAttribute("content")
    ).toBe(PAPER_LIGHT);

    act(() => scheme.setDark(true));
    expect(
      document
        .querySelector('meta[name="theme-color"]')
        ?.getAttribute("content")
    ).toBe(PAPER_DARK);
  });

  it("replaces the head script's class when the saved theme differs", () => {
    root.classList.add("light");
    saved = "dark";
    renderTheme();
    expect(themeClasses()).toEqual(["dark"]);
  });

  it("puts a system theme's class back after React rewrites <html>'s className", () => {
    stubColorScheme(true);
    const reactRoot = createRoot(document);
    function Document({ className }: { className: string }) {
      return (
        <html className={className}>
          <body>
            <AppThemeProvider bindThemeHotkey={false}>
              <span />
            </AppThemeProvider>
          </body>
        </html>
      );
    }
    try {
      act(() => reactRoot.render(<Document className="font-a" />));
      expect(root.classList.contains("font-a")).toBe(true);
      expect(themeClasses()).toEqual(["dark"]);

      act(() => reactRoot.render(<Document className="font-b" />));
      expect(root.classList.contains("font-a")).toBe(false);
      expect(root.classList.contains("font-b")).toBe(true);
      expect(themeClasses()).toEqual(["dark"]);
    } finally {
      act(() => reactRoot.unmount());
      root.className = "";
    }
  });
});

describe("AppThemeProvider's setTheme and persistence", () => {
  it("saves the member's appearance.theme and toasts a refused save", async () => {
    saved = "light";
    const view = renderTheme();
    act(() => view.theme.setTheme("dark"));
    expect(write).toHaveBeenCalledWith({ "appearance.theme": "dark" });

    const refusal = new Error("Settings are locked");
    write.mockImplementationOnce(() => Promise.reject(refusal));
    await act(async () => view.theme.setTheme("dark"));
    expect(toastRefusedWrite).toHaveBeenCalledWith(refusal);
  });

  it("signed out, holds setTheme locally without saving or overwriting localStorage", () => {
    store.set(THEME_STORAGE_KEY, "dark");
    userId = null;
    saved = "system";
    const view = renderTheme();
    act(() => view.theme.setTheme("light"));
    expect(view.theme.theme).toBe("light");
    expect(themeClasses()).toEqual(["light"]);
    expect(write).not.toHaveBeenCalled();
    expect(store.get(THEME_STORAGE_KEY)).toBe("dark");
  });

  it("mirrors the signed-in member's theme into localStorage for the head script", () => {
    saved = "light";
    const view = renderTheme();
    expect(store.get(THEME_STORAGE_KEY)).toBe("light");

    saved = "dark";
    view.rerender(
      <AppThemeProvider bindThemeHotkey={false}>
        <span />
      </AppThemeProvider>
    );
    expect(store.get(THEME_STORAGE_KEY)).toBe("dark");
  });

  it("carries on when localStorage throws", () => {
    stubGlobal("localStorage", {
      setItem: () => {
        throw new Error("denied");
      },
    });
    saved = "dark";
    expect(() => renderTheme()).not.toThrow();
    expect(themeClasses()).toEqual(["dark"]);
  });
});

describe("AppThemeProvider with a kept theme", () => {
  it("signed out on system, follows a kept theme over OS and falls back to OS when empty", () => {
    userId = null;
    const emptyView = renderTheme();
    expect(emptyView.theme.resolvedTheme).toBe("light");
    expect(themeClasses()).toEqual(["light"]);
    emptyView.unmount();

    store.set(THEME_STORAGE_KEY, "dark");
    root.classList.add("dark");
    const keptView = renderTheme();
    expect(keptView.theme.resolvedTheme).toBe("dark");
    expect(themeClasses()).toEqual(["dark"]);
  });

  it("signed out, adopts a theme kept in another tab via storage event", () => {
    userId = null;
    const view = renderTheme();
    expect(themeClasses()).toEqual(["light"]);

    store.set(THEME_STORAGE_KEY, "dark");
    act(() => {
      fireEvent(window, new Event("storage"));
    });
    expect(view.theme.resolvedTheme).toBe("dark");
    expect(themeClasses()).toEqual(["dark"]);
  });

  it("signed in on a saved system theme, ignores a stale kept theme", () => {
    store.set(THEME_STORAGE_KEY, "dark");
    const view = renderTheme();
    expect(view.theme.resolvedTheme).toBe("light");
    expect(themeClasses()).toEqual(["light"]);
  });
});

describe("AppThemeProvider's d key", () => {
  it("toggles the signed-out page theme only when bindThemeHotkey is enabled", () => {
    userId = null;
    saved = "light";
    const bound = renderTheme({ bindThemeHotkey: true });
    act(() => {
      fireEvent.keyDown(window, { key: "d" });
    });
    expect(bound.theme.theme).toBe("dark");
    expect(themeClasses()).toEqual(["dark"]);
    expect(write).not.toHaveBeenCalled();
    bound.unmount();

    const unbound = renderTheme({ bindThemeHotkey: false });
    act(() => {
      fireEvent.keyDown(window, { key: "d" });
    });
    expect(unbound.theme.theme).toBe("light");
    expect(write).not.toHaveBeenCalled();
  });
});

describe("AppThemeProvider while a page hydrates", () => {
  it("keeps the server's markup below it when a system theme resolves first", async () => {
    stubColorScheme(true);
    // The page's code, which the server has and the browser is still loading.
    let code: Promise<void> | null = null;
    function Page() {
      if (code) use(code);
      return <input aria-label="Page" />;
    }
    const element = (
      <AppThemeProvider bindThemeHotkey={false}>
        {/* React looks below for context to update only past an element. */}
        <main>
          <Suspense fallback={null}>
            <Page />
          </Suspense>
        </main>
      </AppThemeProvider>
    );
    const container = document.createElement("div");
    container.innerHTML = renderToString(element);
    document.body.append(container);
    const sent = container.querySelector("input");
    expect(sent).not.toBeNull();

    const loading = Promise.withResolvers<void>();
    code = loading.promise;
    const reactRoot = await act(async () => hydrateRoot(container, element));
    try {
      expect(themeClasses()).toEqual(["dark"]);
      expect(container.querySelector("input")).toBe(sent);
      await act(async () => loading.resolve());
      expect(container.querySelector("input")).toBe(sent);
    } finally {
      await act(async () => reactRoot.unmount());
      container.remove();
    }
  });
});
