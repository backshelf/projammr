import { afterEach, describe, expect, test } from "bun:test";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { expectLabelInName } from "@workspace/test/label-in-name";

import type { Settings as SettingsValues, Snapshot } from "../ipc";
import type { SettingsTab } from "../panel-actions";
import {
  argsOf,
  base,
  mockApp,
  renderScreen,
  signedIn,
  teardown,
} from "../test-support";
import { Settings } from "./settings";

afterEach(teardown);

function settingsOf(
  settings: Partial<SettingsValues> = {},
  rest: Partial<Snapshot> = {}
): Snapshot {
  return signedIn({ settings: { ...base.settings, ...settings }, ...rest });
}

function show(snapshot: Snapshot, initialTab: SettingsTab = "general"): void {
  renderScreen(
    <Settings snapshot={snapshot} initialTab={initialTab} />,
    "settings"
  );
}

const sentSettings = (calls: ReturnType<typeof mockApp>): unknown[] =>
  argsOf(calls, "set_setting");

describe("Settings", () => {
  test("switches tabs, renames machine (ignoring blank/unchanged), opens web devices, and toggles autostart with error handling", async () => {
    const calls = mockApp(base);
    show(settingsOf({ autostart: true }));

    fireEvent.click(screen.getByRole("button", { name: "Devices on web" }));
    const field = screen.getByLabelText("Machine name");
    fireEvent.change(field, { target: { value: "  " } });
    fireEvent.blur(field);
    fireEvent.change(field, { target: { value: "Studio Mac" } });
    fireEvent.blur(field);
    expect(sentSettings(calls)).toEqual([]);

    fireEvent.change(field, { target: { value: "Laptop" } });
    fireEvent.keyDown(field, { key: "Enter" });
    fireEvent.click(screen.getByRole("switch", { name: "Start at login" }));

    await waitFor(() => {
      expect(argsOf(calls, "open_web")).toEqual([
        { path: "/settings/devices" },
      ]);
      expect(sentSettings(calls)).toEqual([
        { key: "machineName", value: "Laptop" },
        { key: "autostart", value: false },
      ]);
    });

    fireEvent.click(screen.getByRole("tab", { name: "Bounces" }));
    expect(screen.getByLabelText("Max upload size")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Live" }));
    expect(screen.getByText(/Live's dit script/)).toBeTruthy();

    await teardown();
    mockApp(base, (command) => {
      if (command === "set_setting")
        throw "Start at login is not set from here yet.";
    });
    show(settingsOf({ autostart: true }));
    fireEvent.click(screen.getByRole("switch", { name: "Start at login" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Start at login is not set from here yet."
    );
    expect(
      screen
        .getByRole("switch", { name: "Start at login" })
        .getAttribute("aria-checked")
    ).toBe("true");
  });

  test("records global shortcut, rejects bare letters, cancels cleanly on Esc, clears, and shows registration errors", async () => {
    const calls = mockApp(base);
    show(
      settingsOf({
        shortcut: "Alt+Shift+D",
        shortcutError: "Alt+Shift+D is taken by another app.",
      })
    );
    expect(screen.getByRole("alert").textContent).toBe(
      "Alt+Shift+D is taken by another app."
    );

    const record = (): HTMLElement => {
      const trigger = screen.getByRole("button", {
        name: /global shortcut\. Press to change it\.|Record global shortcut/,
      });
      expectLabelInName(trigger);
      fireEvent.click(trigger);
      const recordingButton = screen.getByRole("button", {
        name: "Press keys… for the global shortcut",
      });
      expectLabelInName(recordingButton);
      return recordingButton;
    };

    let leakedEsc = false;
    window.addEventListener("keydown", () => (leakedEsc = true), {
      once: true,
    });
    fireEvent.keyDown(record(), { key: "Escape", code: "Escape" });
    expect(leakedEsc).toBe(false);

    const recorder = record();
    fireEvent.keyDown(recorder, { key: "d", code: "KeyD" });
    expect(sentSettings(calls)).toEqual([]);

    fireEvent.keyDown(recorder, {
      key: "∂",
      code: "KeyD",
      altKey: true,
      shiftKey: true,
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Clear the global shortcut" })
    );
    await waitFor(() =>
      expect(sentSettings(calls)).toEqual([
        { key: "shortcut", value: "Alt+Shift+D" },
        { key: "shortcut", value: null },
      ])
    );

    await teardown();
    mockApp(base);
    show(settingsOf({ shortcut: null }));
    const unsetButton = screen.getByRole("button", {
      name: "Record global shortcut",
    });
    expectLabelInName(unsetButton);
  });

  test("validates max upload size and manages watch/excluded folders and picker errors", async () => {
    let pickResult: string[] | null = ["/Users/me", "/Users/me/Music"];
    const calls = mockApp(base, (command) => {
      if (command === "plugin:dialog|open") return pickResult;
    });
    show(
      settingsOf({
        maxUploadMb: 12,
        watchRoots: ["/Users/me"],
        excluded: ["/Users/me/Library", "/Users/me/Trash"],
        builtInExcluded: ["Library", "node_modules", "Trash"],
      }),
      "bounces"
    );

    const upload = screen.getByLabelText("Max upload size");
    fireEvent.change(upload, { target: { value: "12 MB" } });
    fireEvent.blur(upload);
    expect(screen.getByRole("alert").textContent).toContain("whole number");
    expect(sentSettings(calls)).toEqual([]);

    fireEvent.change(upload, { target: { value: "25" } });
    fireEvent.keyDown(upload, { key: "Enter" });

    const [add] = screen.getAllByRole("button", { name: "Add folder…" });
    fireEvent.click(add!);
    await waitFor(() =>
      expect(sentSettings(calls)).toEqual([
        { key: "maxUploadMb", value: 25 },
        { key: "watchRoots", value: ["/Users/me", "/Users/me/Music"] },
      ])
    );

    fireEvent.click(screen.getByRole("button", { name: "Remove ~/Library" }));
    await waitFor(() =>
      expect(sentSettings(calls)).toEqual([
        { key: "maxUploadMb", value: 25 },
        { key: "watchRoots", value: ["/Users/me", "/Users/me/Music"] },
        { key: "excluded", value: ["/Users/me/Trash"] },
      ])
    );

    pickResult = null;
    fireEvent.click(add!);
    expect(sentSettings(calls)).toHaveLength(3);

    fireEvent.click(
      screen.getByRole("button", { name: "3 built-in exclusions" })
    );
    expect(
      screen.getByText("Always skipped: Library, node_modules, Trash.")
    ).toBeTruthy();

    await teardown();
    mockApp(base, (command) => {
      if (command === "plugin:dialog|open")
        throw "The folder picker couldn't open.";
    });
    show(settingsOf({ watchRoots: [] }), "bounces");
    expect(screen.getByText(/Watching entire home folder/)).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Add folder…" })[0]!);
    expect((await screen.findByRole("alert")).textContent).toBe(
      "The folder picker couldn't open."
    );
  });

  test("manages ignored bounces and never-here folders inside disclosure", async () => {
    const calls = mockApp(base, (command) => {
      if (command === "forget_never_here") throw "That folder isn't marked.";
    });
    show(
      settingsOf({
        neverHereFolders: ["/Users/me/Bounces/old"],
        rejectedFiles: [
          {
            fingerprint: "dit:100:abc",
            name: "demo take 3.wav",
            folder: "/Users/me/Music/Exports",
          },
          { fingerprint: "dit:200:def", name: null, folder: null },
        ],
      }),
      "bounces"
    );

    fireEvent.click(
      screen.getByRole("button", { name: /Ignored bounces & folders \(3\)/ })
    );
    expect(
      screen.getByRole("button", {
        name: "Forget Unnamed file (200 Bytes · def)",
      })
    ).toBeTruthy();

    fireEvent.click(
      screen.getByRole("button", { name: "Forget demo take 3.wav" })
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Forget ~/Bounces/old" })
    );

    await waitFor(() =>
      expect(argsOf(calls, "forget_rejection")).toEqual([
        { fingerprint: "dit:100:abc" },
      ])
    );
    expect((await screen.findByRole("alert")).textContent).toBe(
      "That folder isn't marked."
    );
  });

  test("manages Live script states, CLI install, and Screen Recording permission", async () => {
    const calls = mockApp(base, (command) => {
      if (command === "install_cli")
        throw "dit can't link the command under the dev identifier.";
    });
    show(
      settingsOf(
        { cliInstalled: null },
        {
          script: {
            state: "connected",
            live: "12.4.6",
            path: "/Users/me/Music/Ableton/User Library/Remote Scripts/dit",
          },
          permissions: { screenRecording: false },
        }
      )
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Install the dit command" })
    );
    expect((await screen.findByRole("alert")).textContent).toContain(
      "dev identifier"
    );

    fireEvent.click(screen.getByRole("tab", { name: "Live" }));
    expect(screen.getByText("Connected · Live 12.4.6")).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "Reinstall Live's dit script" })
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Open System Settings" })
    );
    await waitFor(() => {
      expect(argsOf(calls, "install_script")).toHaveLength(1);
      expect(argsOf(calls, "request_screen_recording")).toHaveLength(1);
    });

    await teardown();
    mockApp(base);
    show(
      settingsOf(
        {},
        {
          script: { state: "live-not-found", live: null, path: null },
          permissions: { screenRecording: true },
        }
      ),
      "live"
    );
    expect(screen.getByText("Live wasn't found.")).toBeTruthy();
    expect(screen.getByText("Screen Recording: Allowed")).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Open System Settings" })
    ).toBeNull();
  });

  test("saves AI model, endpoint URL, API key, and runs connection test", async () => {
    const calls = mockApp(base);
    show(
      settingsOf({
        llm: {
          provider: "openrouter",
          baseUrl: "",
          model: "",
          hasApiKey: true,
          ready: true,
        },
      }),
      "ai"
    );

    const modelField = screen.getByLabelText("Model");
    fireEvent.change(modelField, {
      target: { value: "deepseek/deepseek-chat" },
    });
    fireEvent.blur(modelField);

    const urlField = screen.getByLabelText("Endpoint URL");
    fireEvent.change(urlField, {
      target: { value: "https://openrouter.ai/api/v1" },
    });
    fireEvent.keyDown(urlField, { key: "Enter" });

    const keyField = screen.getByLabelText("API key");
    fireEvent.change(keyField, { target: { value: "sk-or-test" } });
    const saveBtn = screen.getByRole("button", { name: "Save" });
    const clearBtn = screen.getByRole("button", { name: "Clear" });
    const testBtn = screen.getByRole("button", { name: "Test" });
    expect(saveBtn.getAttribute("data-size")).toBe("default");
    expect(clearBtn.getAttribute("data-size")).toBe("default");
    expect(testBtn.getAttribute("data-size")).toBe("default");

    fireEvent.click(saveBtn);
    await waitFor(() =>
      expect(argsOf(calls, "set_llm_api_key")).toEqual([{ key: "sk-or-test" }])
    );
    fireEvent.click(clearBtn);
    await waitFor(() =>
      expect(argsOf(calls, "set_llm_api_key")).toEqual([
        { key: "sk-or-test" },
        { key: null },
      ])
    );
    fireEvent.click(testBtn);

    expect(await screen.findByText("Connected")).toBeTruthy();
    expect(sentSettings(calls)).toEqual([
      { key: "llmModel", value: "deepseek/deepseek-chat" },
      { key: "llmBaseUrl", value: "https://openrouter.ai/api/v1" },
    ]);
    expect(argsOf(calls, "test_llm")).toHaveLength(1);
  });

  test("adapts shortcuts, CLI install, permissions visibility, Live menu path, and credential store copy per platform", async () => {
    for (const spec of [
      {
        platform: "macos" as const,
        shortcutText: "⌥⇧D",
        refusalText: /⌃, ⌥ or ⌘/,
        cliText: /\/usr\/local\/bin/,
        watchEmpty: /home folder \(~\/\)/,
        liveMenu: /Live › Settings › Link, Tempo & MIDI/,
        hasPermissions: true,
        keyDesc: "Stored in macOS Keychain, never written to config.toml.",
        keyFact: "Stored in Keychain",
      },
      {
        platform: "windows" as const,
        shortcutText: "Alt+Shift+D",
        refusalText: /Ctrl, Alt or Win/,
        cliText: /%LOCALAPPDATA%\\dit\\bin/,
        watchEmpty: /^Watching entire home folder\. Add folders/,
        liveMenu: /Options › Settings › Link, Tempo & MIDI/,
        hasPermissions: false,
        keyDesc:
          "Stored in Windows Credential Manager, never written to config.toml.",
        keyFact: "Stored in Windows Credential Manager",
      },
      {
        platform: "linux" as const,
        shortcutText: "Alt+Shift+D",
        refusalText: /Ctrl, Alt or Super/,
        cliText: /~\/\.local\/bin/,
        watchEmpty: /home folder \(~\/\)/,
        liveMenu: /Options › Settings › Link, Tempo & MIDI/,
        hasPermissions: false,
        keyDesc: "Stored in the system keyring, never written to config.toml.",
        keyFact: "Stored in system keyring",
      },
    ]) {
      const snapshot = settingsOf(
        {
          shortcut: "Alt+Shift+D",
          cliInstalled: null,
          watchRoots: [],
          llm: {
            provider: "openrouter",
            baseUrl: "",
            model: "",
            hasApiKey: true,
            ready: true,
          },
        },
        {
          host: { platform: spec.platform },
          script: { state: "not-installed", live: null, path: null },
          permissions: { screenRecording: false },
        }
      );
      mockApp(snapshot);
      renderScreen(
        <Settings snapshot={snapshot} initialTab="general" />,
        "settings",
        spec.platform
      );

      const shortcutBtn = screen.getByRole("button", {
        name: /global shortcut\. Press to change it\./,
      });
      expectLabelInName(shortcutBtn);
      expect(shortcutBtn.textContent).toContain(spec.shortcutText);
      fireEvent.click(shortcutBtn);
      const recordingBtn = screen.getByRole("button", {
        name: "Press keys… for the global shortcut",
      });
      expectLabelInName(recordingBtn);
      fireEvent.keyDown(recordingBtn, { key: "d", code: "KeyD" });
      expect(screen.getByRole("alert").textContent).toMatch(spec.refusalText);
      expect(screen.getByText(spec.cliText)).toBeTruthy();

      fireEvent.click(screen.getByRole("tab", { name: "Bounces" }));
      expect(screen.getByText(spec.watchEmpty)).toBeTruthy();

      fireEvent.click(screen.getByRole("tab", { name: "Live" }));
      expect(screen.getByText(spec.liveMenu)).toBeTruthy();
      if (spec.hasPermissions) {
        expect(screen.getByText(/Screen Recording:/)).toBeTruthy();
        expect(screen.getByText(/macOS asks before dit reads/)).toBeTruthy();
        expect(
          screen.getByRole("button", { name: "Open System Settings" })
        ).toBeTruthy();
      } else {
        expect(screen.queryByText(/Screen Recording/)).toBeNull();
        expect(screen.queryByText(/macOS asks before dit reads/)).toBeNull();
        expect(
          screen.queryByRole("button", { name: "Open System Settings" })
        ).toBeNull();
      }

      fireEvent.click(screen.getByRole("tab", { name: "AI" }));
      expect(screen.getByText(spec.keyDesc)).toBeTruthy();
      expect(screen.getByText(spec.keyFact)).toBeTruthy();

      await teardown();
    }
  });

  test("deduplicates Enter followed immediately by blur on Settings text inputs while set_setting is in flight", async () => {
    let resolveSave: (() => void) | null = null;
    const calls = mockApp(base, (command) => {
      if (command === "set_setting") {
        return new Promise<void>((resolve) => {
          resolveSave = resolve;
        });
      }
    });
    show(settingsOf({ machineName: "Studio Mac" }), "general");

    const field = screen.getByLabelText("Machine name");
    fireEvent.change(field, { target: { value: "Tour Rig" } });
    fireEvent.keyDown(field, { key: "Enter" });
    fireEvent.blur(field);

    expect(sentSettings(calls)).toEqual([
      { key: "machineName", value: "Tour Rig" },
    ]);
    expect(resolveSave).not.toBeNull();
    resolveSave!();
    await waitFor(() => expect(screen.getByText("Saved")).toBeTruthy());
    expect(sentSettings(calls)).toHaveLength(1);
  });

  test("toggles Ambient motion, mirrors data-ambient='off' onto <html>, and handles blocked localStorage", async () => {
    const originalStorage = globalThis.localStorage;
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => store.set(key, value),
      },
    });
    try {
      document.documentElement.removeAttribute("data-ambient");
      mockApp(base);
      show(settingsOf(), "general");

      const toggle = screen.getByRole("switch", { name: "Ambient motion" });
      expect(toggle.getAttribute("aria-checked")).toBe("true");
      expect(document.documentElement.getAttribute("data-ambient")).toBeNull();

      fireEvent.click(toggle);
      await waitFor(() =>
        expect(toggle.getAttribute("aria-checked")).toBe("false")
      );
      expect(document.documentElement.getAttribute("data-ambient")).toBe("off");
      expect(store.get("projammr-ambient")).toBe("off");

      // Blocked localStorage still toggles in-memory without throwing.
      Object.defineProperty(globalThis, "localStorage", {
        configurable: true,
        value: {
          getItem: () => {
            throw new Error("denied");
          },
          setItem: () => {
            throw new Error("denied");
          },
        },
      });
      fireEvent.click(toggle);
      await waitFor(() =>
        expect(toggle.getAttribute("aria-checked")).toBe("true")
      );
      expect(document.documentElement.getAttribute("data-ambient")).toBeNull();
    } finally {
      document.documentElement.removeAttribute("data-ambient");
      Object.defineProperty(globalThis, "localStorage", {
        configurable: true,
        value: originalStorage,
      });
    }
  });
});
