import { describe, expect, test } from "bun:test";

import {
  ariaModShortcut,
  detectPlatform,
  formatModShortcut,
  platformMeta,
} from "./platform";

describe("platform", () => {
  test("formats primary-modifier shortcut badges and aria-keyshortcuts per platform", () => {
    expect(formatModShortcut("Enter", "macos")).toBe("⌘↩");
    expect(formatModShortcut(",", "macos")).toBe("⌘,");
    expect(formatModShortcut("O", "macos")).toBe("⌘O");
    expect(formatModShortcut("[", "macos")).toBe("⌘[");
    expect(ariaModShortcut("Enter", "macos")).toBe("Meta+Enter");
    expect(ariaModShortcut("[", "macos")).toBe("Meta+[");

    for (const platform of ["windows", "linux"] as const) {
      expect(formatModShortcut("Enter", platform)).toBe("Ctrl+Enter");
      expect(formatModShortcut(",", platform)).toBe("Ctrl+,");
      expect(formatModShortcut("O", platform)).toBe("Ctrl+O");
      expect(formatModShortcut("[", platform)).toBe("Ctrl+[");
      expect(ariaModShortcut("Enter", platform)).toBe("Control+Enter");
      expect(ariaModShortcut("[", platform)).toBe("Control+[");
    }
  });

  test("provides platform-specific credential store, permissions, and CLI metadata", () => {
    expect(platformMeta("macos").credentialStoreShort).toBe("Keychain");
    expect(platformMeta("macos").hasMacPermissions).toBe(true);
    expect(platformMeta("macos").cliInstallDescription).toContain(
      "/usr/local/bin"
    );

    expect(platformMeta("windows").credentialStoreShort).toBe(
      "Windows Credential Manager"
    );
    expect(platformMeta("windows").hasMacPermissions).toBe(false);
    expect(platformMeta("windows").cliInstallDescription).toContain(
      "%LOCALAPPDATA%\\dit\\bin"
    );

    expect(platformMeta("linux").credentialStoreShort).toBe("system keyring");
    expect(platformMeta("linux").hasMacPermissions).toBe(false);
    expect(platformMeta("linux").cliInstallDescription).toContain(
      "~/.local/bin"
    );
  });

  test("detectPlatform resolves Windows, Linux, and macOS navigator hints", () => {
    expect(
      detectPlatform({
        platform: "Win32",
        userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
      })
    ).toBe("windows");
    expect(
      detectPlatform({
        platform: "Linux x86_64",
        userAgent: "Mozilla/5.0 (X11; Linux x86_64)",
      })
    ).toBe("linux");
    expect(
      detectPlatform({
        platform: "MacIntel",
        userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
      })
    ).toBe("macos");
    expect(detectPlatform(null)).toBe("macos");
    expect(detectPlatform({ platform: "", userAgent: "" })).toBe("macos");
  });
});
