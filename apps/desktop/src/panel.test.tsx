import { afterEach, describe, expect, test } from "bun:test";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { emit, TauriEvent } from "@tauri-apps/api/event";
import { MotionProvider } from "@workspace/ui/components/motion-provider";

import { STATE_EVENT } from "./ipc";
import { Panel } from "./panel";
import { card } from "./renders/test-cards";
import {
  argsOf,
  base,
  mockApp,
  signedIn,
  snapshotWith,
  teardown,
} from "./test-support";

afterEach(teardown);

function showPanel(): void {
  render(
    <MotionProvider>
      <Panel />
    </MotionProvider>
  );
}

async function openMenuItem(name: string): Promise<void> {
  fireEvent.click(screen.getByRole("button", { name: /^Menu/ }));
  fireEvent.click(
    await screen.findByRole("menuitem", { name: new RegExp(`^${name}`) })
  );
}

describe("Panel", () => {
  test("routes screens across auth, machine-name, adopt offer, open set, and repos as state pushes arrive", async () => {
    mockApp(base);
    showPanel();
    expect(screen.getByText("Waiting for the app…")).toBeTruthy();
    expect(await screen.findByText("WDJB-MJHT")).toBeTruthy();

    await act(() =>
      emit(
        STATE_EVENT,
        signedIn({ machine: { name: null, refused: "Studio Mac" } })
      )
    );
    expect(
      await screen.findByText(/Another of your machines is called Studio Mac/)
    ).toBeTruthy();

    await act(() => emit(STATE_EVENT, signedIn({ open: null })));
    expect(await screen.findByRole("heading", { name: "Repos" })).toBeTruthy();

    await act(() => emit(STATE_EVENT, signedIn()));
    expect(
      await screen.findByRole("heading", { name: "science123" })
    ).toBeTruthy();

    await act(() =>
      emit(STATE_EVENT, signedIn({ adoptOffer: base.adoptOffer }))
    );
    expect(
      await screen.findByRole("heading", { name: "Track this project?" })
    ).toBeTruthy();

    await act(() =>
      emit(
        STATE_EVENT,
        snapshotWith({
          auth: { state: "revoked", host: "https://h.example", pending: null },
        })
      )
    );
    expect(
      await screen.findByText(/Signed out of https:\/\/h\.example/)
    ).toBeTruthy();
  });

  test("shows notices without overlapping masthead and displays waiting renders on set and repo screens", async () => {
    mockApp(
      signedIn({
        notices: ["The previous session may still be open."],
        renders: [card()],
      })
    );
    showPanel();

    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toBe(
        "The previous session may still be open."
      )
    );
    expect(
      screen.getByRole("region", { name: "The open set" }).className
    ).not.toContain("-mt-4");
    expect(
      screen.getByRole("listitem", { name: "science123 v4.wav" })
    ).toBeTruthy();

    await act(() => emit(STATE_EVENT, signedIn({ notices: [], renders: [] })));
    await waitFor(() => {
      expect(
        screen.getByRole("region", { name: "The open set" }).className
      ).toContain("-mt-4");
      expect(screen.queryByRole("heading", { name: /New bounce/ })).toBeNull();
    });

    await act(() =>
      emit(STATE_EVENT, signedIn({ open: null, renders: [card()] }))
    );
    expect(await screen.findByRole("heading", { name: "Repos" })).toBeTruthy();
    expect(
      screen.getByRole("listitem", { name: "science123 v4.wav" })
    ).toBeTruthy();
  });

  test("handles restore link lifecycle and Esc (cancels while idle, hides while running)", async () => {
    const pendingRestore = {
      commitId: 4412,
      message: "added strings",
      set: "science",
      branch: "restore-a1b2c3d",
      repoName: "science Project",
      cloneFolderName: "science Project",
      daw: null,
      projectId: 4,
      needsClone: false,
      problem: null,
    };
    const calls = mockApp(
      signedIn({ pendingRestore, restore: { state: "idle" } })
    );
    showPanel();
    await screen.findByRole("textbox", { name: "Branch name" });

    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() =>
      expect(argsOf(calls, "cancel_restore")).toHaveLength(1)
    );
    expect(argsOf(calls, "hide_panel")).toHaveLength(0);

    await act(() =>
      emit(
        STATE_EVENT,
        signedIn({
          pendingRestore,
          restore: { state: "writing", file: "science @restore-a1b2.als" },
        })
      )
    );
    expect(
      await screen.findByText("Writing science @restore-a1b2.als\u2026")
    ).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(argsOf(calls, "hide_panel")).toHaveLength(1);
    expect(argsOf(calls, "cancel_restore")).toHaveLength(1);

    await act(() =>
      emit(
        STATE_EVENT,
        signedIn({
          pendingRestore,
          restore: {
            state: "opened",
            file: "science @restore-a1b2.als",
            note: null,
          },
        })
      )
    );
    expect(await screen.findByText("Opened in Live")).toBeTruthy();

    await act(() => emit(STATE_EVENT, signedIn({ pendingRestore: null })));
    expect(
      await screen.findByRole("heading", { name: "science123" })
    ).toBeTruthy();
  });

  test("navigates menu screens, hides unreachable items on blocking screens, and handles sign-out/quit/errors", async () => {
    const calls = mockApp(
      signedIn({
        update: { state: "available", version: "0.10.0" },
        backfill: { state: "running" },
      }),
      (command) => {
        if (command === "sign_out") throw "Can't reach the Keychain.";
      }
    );
    showPanel();
    await screen.findByRole("heading", { name: "science123" });

    const menuBtn = screen.getByRole("button", {
      name: "Menu, attention needed",
    });
    expect(menuBtn.querySelector(".bg-art")).not.toBeNull();

    await openMenuItem("Settings");
    await screen.findByRole("heading", { name: "Settings" });
    fireEvent.click(
      screen.getByRole("button", { name: "Menu, attention needed" })
    );
    await screen.findByRole("menuitem", { name: "Repos" });
    expect(screen.queryByRole("menuitem", { name: "Settings" })).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "Menu, attention needed" })
    );
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await screen.findByRole("heading", { name: "science123" });

    await openMenuItem("Sign out");
    await screen.findByRole("heading", { name: "Sign out" });
    expect(argsOf(calls, "sign_out")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Can't reach the Keychain."
    );
    expect(argsOf(calls, "sign_out")).toHaveLength(1);

    await openMenuItem("Quit");
    await waitFor(() => expect(argsOf(calls, "quit")).toHaveLength(1));

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await screen.findByRole("heading", { name: "science123" });

    await act(() =>
      emit(
        STATE_EVENT,
        signedIn({ machine: { name: null, refused: "Studio Mac" } })
      )
    );
    await screen.findByRole("heading", { name: "Name this computer" });
    fireEvent.click(screen.getByRole("button", { name: "Menu" }));
    await screen.findByRole("menuitem", { name: /^Quit/ });
    expect(screen.queryByRole("menuitem", { name: "Settings" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "Repos" })).toBeNull();
  });

  test("handles app updates (available, installing disabled, failed, error) including when signed out", async () => {
    const calls = mockApp(
      snapshotWith({
        auth: { state: "signed-out", host: null, pending: null },
        update: { state: "available", version: "0.10.0" },
      })
    );
    showPanel();
    await screen.findByRole("button", { name: "Sign in" });
    await openMenuItem("Update to 0.10.0");
    await waitFor(() =>
      expect(argsOf(calls, "install_update")).toHaveLength(1)
    );

    await act(() =>
      emit(
        STATE_EVENT,
        signedIn({ update: { state: "installing", version: "0.10.0" } })
      )
    );
    fireEvent.click(screen.getByRole("button", { name: "Menu" }));
    const updating = await screen.findByRole("menuitem", { name: "Updating…" });
    expect(updating.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(updating);
    expect(argsOf(calls, "install_update")).toHaveLength(1);
    fireEvent.keyDown(window, { key: "Escape" });

    await teardown();
    mockApp(
      signedIn({
        update: {
          state: "failed",
          version: "0.10.0",
          message: "Couldn't update to 0.10.0. Try again later.",
        },
      }),
      (command) => {
        if (command === "install_update")
          throw "This build doesn't update itself.";
      }
    );
    showPanel();
    await screen.findByRole("heading", { name: "science123" });
    await openMenuItem("Update to 0.10.0");
    expect(
      await screen.findByText("This build doesn't update itself.")
    ).toBeTruthy();
  });

  test("opens backfill window and tracks folders via picker, handling cancel and backend errors", async () => {
    let pickResult: string | null = "/Users/me/Music/other Project";
    const calls = mockApp(
      signedIn({ backfill: { state: "paused" } }),
      (command) => {
        if (command === "plugin:dialog|open") return pickResult;
        if (command === "open_backfill") throw "The window can't open.";
      }
    );
    showPanel();
    await screen.findByRole("heading", { name: "science123" });

    fireEvent.click(
      screen.getByRole("button", { name: "Menu, attention needed" })
    );
    const backfill = await screen.findByRole("menuitem", {
      name: /^Bring in projects…/,
    });
    expect(backfill.textContent).toBe("Bring in projects…Paused");
    fireEvent.click(backfill);
    expect(await screen.findByText("The window can't open.")).toBeTruthy();

    await openMenuItem("Track a folder");
    await waitFor(() =>
      expect(argsOf(calls, "track_folder")).toEqual([
        { folder: "/Users/me/Music/other Project" },
      ])
    );

    pickResult = null;
    await openMenuItem("Track a folder");
    expect(argsOf(calls, "track_folder")).toHaveLength(1);
  });

  test("handles Esc/⌘, navigation, shortcut recording Esc precedence, and Settings tab reset after Raise limit", async () => {
    const calls = mockApp(
      signedIn({
        renders: [
          card({
            id: 9,
            state: "over-limit",
            message: "No file of it fits 40 MB.",
          }),
        ],
      })
    );
    showPanel();
    await screen.findByRole("heading", { name: "science123" });

    fireEvent.click(screen.getByRole("button", { name: "Raise limit" }));
    await screen.findByRole("heading", { name: "Settings" });
    expect(
      screen.getByRole("tab", { name: "Bounces" }).getAttribute("aria-selected")
    ).toBe("true");

    fireEvent.keyDown(window, { key: "Escape" });
    await screen.findByRole("heading", { name: "science123" });
    expect(argsOf(calls, "hide_panel")).toHaveLength(0);

    fireEvent.keyDown(window, { key: ",", metaKey: true });
    await screen.findByRole("heading", { name: "Settings" });
    expect(
      screen.getByRole("tab", { name: "General" }).getAttribute("aria-selected")
    ).toBe("true");

    fireEvent.click(
      await screen.findByRole("button", {
        name: /global shortcut\. Press to change it\.|Record global shortcut/,
      })
    );
    fireEvent.keyDown(
      screen.getByRole("button", {
        name: "Press keys… for the global shortcut",
      }),
      { key: "Escape", code: "Escape" }
    );
    expect(screen.getByRole("heading", { name: "Settings" })).toBeTruthy();
    expect(argsOf(calls, "hide_panel")).toHaveLength(0);

    fireEvent.keyDown(window, { key: "Escape" });
    await screen.findByRole("heading", { name: "science123" });
    fireEvent.keyDown(window, { key: "Escape" });
    expect(argsOf(calls, "hide_panel")).toHaveLength(1);
  });

  test("focuses repo filter on WINDOW_FOCUS and transfers focus across screen transitions", async () => {
    mockApp(signedIn({ open: null }));
    showPanel();
    const filter = await screen.findByLabelText("Filter repos");

    await waitFor(async () => {
      await emit(TauriEvent.WINDOW_FOCUS);
      expect(document.activeElement).toBe(filter);
    });

    await act(() => emit(STATE_EVENT, signedIn()));
    const commitBox = await screen.findByRole("textbox", {
      name: "Commit message",
    });
    await waitFor(() => expect(document.activeElement).toBe(commitBox));
  });

  test("renders platform-specific Settings shortcut in menu and responds to Ctrl+, on Windows and Linux", async () => {
    for (const spec of [
      {
        platform: "macos" as const,
        shortcut: "⌘,",
        eventInit: { key: ",", metaKey: true },
      },
      {
        platform: "windows" as const,
        shortcut: "Ctrl+,",
        eventInit: { key: ",", ctrlKey: true },
      },
      {
        platform: "linux" as const,
        shortcut: "Ctrl+,",
        eventInit: { key: ",", ctrlKey: true },
      },
    ]) {
      mockApp(signedIn({ host: { platform: spec.platform } }));
      showPanel();
      await screen.findByRole("heading", { name: "science123" });

      fireEvent.click(screen.getByRole("button", { name: "Menu" }));
      const settingsItem = await screen.findByRole("menuitem", {
        name: /^Settings/,
      });
      expect(settingsItem.textContent).toContain(spec.shortcut);
      fireEvent.keyDown(window, { key: "Escape" });

      fireEvent.keyDown(window, spec.eventInit);
      await screen.findByRole("heading", { name: "Settings" });
      await teardown();
    }
  });

  test("routes to MergeConflictScreen when snapshot.merge is active without blocking Settings, Repos, or Esc", async () => {
    const calls = mockApp(signedIn());
    showPanel();
    await screen.findByRole("heading", { name: "science123" });

    await act(() => emit(STATE_EVENT, signedIn({ merge: base.merge })));
    expect(
      await screen.findByRole("heading", { name: "Choose track versions" })
    ).toBeTruthy();

    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(argsOf(calls, "hide_panel")).toHaveLength(1));
    expect(argsOf(calls, "abort_merge")).toHaveLength(0);

    // Overflow menu still exposes Settings and Repos during a conflict.
    fireEvent.click(screen.getByRole("button", { name: "Menu" }));
    await screen.findByRole("menuitem", { name: /^Settings/ });
    expect(screen.getByRole("menuitem", { name: "Repos" })).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });

    // Settings keyboard shortcut opens Settings without aborting the conflict.
    fireEvent.keyDown(window, { key: ",", metaKey: true });
    await screen.findByRole("heading", { name: "Settings" });
    expect(argsOf(calls, "abort_merge")).toHaveLength(0);

    // Returning from Settings goes back to Choose track versions.
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(
      await screen.findByRole("heading", { name: "Choose track versions" })
    ).toBeTruthy();

    // Back button on Choose track versions goes to Repos without aborting.
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await screen.findByRole("heading", { name: "Repos" });
    expect(argsOf(calls, "close_merge_conflict")).toHaveLength(1);
    expect(argsOf(calls, "abort_merge")).toHaveLength(0);

    // Switching to an unrelated set clears merge and shows the active set screen.
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await act(() => emit(STATE_EVENT, signedIn({ merge: null })));
    expect(
      await screen.findByRole("heading", { name: "science123" })
    ).toBeTruthy();
  });

  test("renders global sync status band above Repos when Live is closed and retries failed pushes", async () => {
    let finishRetry: () => void = () => undefined;
    const failedRepos = signedIn({
      live: false,
      open: null,
      connection: "refused",
      push: {
        state: "failed",
        pending: 1,
        message: "connection reset",
        progress: null,
      },
    });
    const calls = mockApp(failedRepos, (command) => {
      if (command === "retry_push") {
        return new Promise<void>((resolve) => {
          finishRetry = resolve;
        });
      }
      return undefined;
    });
    showPanel();

    expect(await screen.findByRole("heading", { name: "Repos" })).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toBe(
      "projammr.example refused the push: connection reset."
    );

    const retryBtn = screen.getByRole("button", {
      name: "Retry push",
    }) as HTMLButtonElement;
    expect(retryBtn.disabled).toBe(false);

    fireEvent.click(retryBtn);
    const retryingBtn = (await screen.findByRole("button", {
      name: "Retrying…",
    })) as HTMLButtonElement;
    expect(retryingBtn.disabled).toBe(true);
    expect(argsOf(calls, "retry_push")).toHaveLength(1);

    await act(async () => {
      finishRetry();
    });

    await act(() =>
      emit(
        STATE_EVENT,
        signedIn({
          live: false,
          open: null,
          connection: "online",
          push: {
            state: "pushing",
            pending: 1,
            message: null,
            progress: { done: 0, total: 1 },
          },
        })
      )
    );
    const pushStatus = screen
      .getAllByRole("status")
      .find((el) => el.textContent === "Pushing to projammr.example…");
    expect(pushStatus).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Retry push" })).toBeNull();

    await act(() => emit(STATE_EVENT, signedIn({ live: false, open: null })));
    expect(
      screen.getAllByRole("status").every((el) => el.textContent === "")
    ).toBe(true);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  test("shows waiting and offline sync band across SetScreen and Settings and coordinates flushTop", async () => {
    const waitingSet = signedIn({
      connection: "offline",
      push: {
        state: "waiting",
        pending: 2,
        message: "The hub is unreachable.",
        progress: null,
      },
    });
    mockApp(waitingSet);
    showPanel();

    expect(
      await screen.findByRole("heading", { name: "science123" })
    ).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe(
      "The hub is unreachable. 2 repos queued locally."
    );
    expect(screen.getByRole("button", { name: "Retry push" })).toBeTruthy();
    expect(
      screen.getByRole("region", { name: "The open set" }).className
    ).not.toContain("-mt-4");

    await openMenuItem("Settings");
    expect(
      await screen.findByRole("heading", { name: "Settings" })
    ).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe(
      "The hub is unreachable. 2 repos queued locally."
    );

    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await screen.findByRole("heading", { name: "science123" });

    await act(() => emit(STATE_EVENT, signedIn()));
    await waitFor(() => {
      expect(screen.queryByRole("status")).toBeNull();
      expect(
        screen.getByRole("region", { name: "The open set" }).className
      ).toContain("-mt-4");
    });
  });

  test("returns to prior screen on Cancel or Esc from Sign out confirmation without signing out or hiding panel", async () => {
    const calls = mockApp(
      signedIn({
        push: { state: "waiting", pending: 2, message: null, progress: null },
      })
    );
    showPanel();
    await screen.findByRole("heading", { name: "science123" });

    // Open Sign out from Settings and press Esc -> returns to Settings.
    await openMenuItem("Settings");
    await screen.findByRole("heading", { name: "Settings" });
    await openMenuItem("Sign out");
    await screen.findByRole("heading", { name: "Sign out" });
    expect(
      screen.getByText(
        "2 repos have changes waiting to push. Signing out stops background sync until you sign in again."
      )
    ).toBeTruthy();
    expect(argsOf(calls, "sign_out")).toHaveLength(0);

    fireEvent.keyDown(window, { key: "Escape" });
    await screen.findByRole("heading", { name: "Settings" });
    expect(argsOf(calls, "sign_out")).toHaveLength(0);
    expect(argsOf(calls, "hide_panel")).toHaveLength(0);

    // Confirming Sign out invokes sign_out and transitions to SignIn once snapshot updates.
    await openMenuItem("Sign out");
    await screen.findByRole("heading", { name: "Sign out" });
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(argsOf(calls, "sign_out")).toHaveLength(1));

    await act(() =>
      emit(
        STATE_EVENT,
        snapshotWith({
          auth: {
            state: "signed-out",
            host: "https://projammr.example",
            pending: null,
          },
        })
      )
    );
    expect(
      await screen.findByRole("heading", { name: "Sign in" })
    ).toBeTruthy();
  });

  test("recovers keychain-locked session via Try again -> retry_auth -> signed-in", async () => {
    const calls = mockApp(
      snapshotWith({
        auth: {
          state: "keychain-locked",
          host: "https://projammr.example",
          pending: null,
        },
      })
    );
    showPanel();

    const tryAgain = await screen.findByRole("button", { name: "Try again" });
    expect(screen.queryByLabelText("Instance")).toBeNull();
    fireEvent.click(tryAgain);
    await waitFor(() => expect(argsOf(calls, "retry_auth")).toHaveLength(1));

    await act(() => emit(STATE_EVENT, signedIn()));
    expect(
      await screen.findByRole("heading", { name: "science123" })
    ).toBeTruthy();
  });

  test("mirrors persisted ambient preference onto <html> on mount", async () => {
    const originalStorage = globalThis.localStorage;
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (key: string) => (key === "projammr-ambient" ? "off" : null),
        setItem: () => {},
      },
    });
    try {
      document.documentElement.removeAttribute("data-ambient");
      mockApp(signedIn());
      showPanel();
      await waitFor(() =>
        expect(document.documentElement.getAttribute("data-ambient")).toBe(
          "off"
        )
      );
    } finally {
      document.documentElement.removeAttribute("data-ambient");
      Object.defineProperty(globalThis, "localStorage", {
        configurable: true,
        value: originalStorage,
      });
    }
  });

  test("uses a fluid max-width main container so the panel reflows at 320px", async () => {
    mockApp(signedIn());
    showPanel();
    await screen.findByRole("heading", { name: "science123" });

    const classes = screen.getByRole("main").className.split(/\s+/);
    expect(classes).toContain("w-full");
    expect(classes).toContain("max-w-[400px]");
    expect(classes).not.toContain("w-[400px]");
  });
});
