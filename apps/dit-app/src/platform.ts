import { createContext, use } from "react";

import type { Platform } from "./ipc";

/** Platform-owned presentation rules and copy so components never branch on OS names. */
export type PlatformMeta = {
  /** Whether Apple symbol shortcuts (`⌘`, `⌥`, `⇧`, `⌃`) are used instead of `Ctrl+` / `Alt+` words. */
  appleShortcuts: boolean;
  /** How the credential store reads in a sentence ("the Keychain", "Windows Credential Manager", "the system keyring"). */
  credentialStoreInSentence: string;
  /** How the credential store reads in API key descriptions ("macOS Keychain", "Windows Credential Manager", "the system keyring"). */
  credentialStoreDescription: string;
  /** Short credential store name for facts badges ("Keychain", "Windows Credential Manager", "system keyring"). */
  credentialStoreShort: string;
  /** Description shown before installing the `dit` CLI command. */
  cliInstallDescription: string;
  /** Notice shown in Bounces settings when no explicit watch folders are configured. */
  emptyWatchRootsNotice: string;
  /** Ableton Live settings menu path for enabling the dit remote script. */
  liveSettingsMenu: string;
  /** Whether the OS uses macOS Screen Recording and TCC folder-access permissions. */
  hasMacPermissions: boolean;
  /** Refusal message when recording a global shortcut without a required modifier key. */
  needsModifierMessage: string;
  /** Modifier key labels for global shortcut display. */
  modifiers: Readonly<Record<"Ctrl" | "Alt" | "Shift" | "Super", string>>;
};

const PLATFORM_META: Readonly<Record<Platform, PlatformMeta>> = {
  macos: {
    appleShortcuts: true,
    credentialStoreInSentence: "the Keychain",
    credentialStoreDescription: "macOS Keychain",
    credentialStoreShort: "Keychain",
    cliInstallDescription:
      "Links dit into /usr/local/bin so a terminal can run it. macOS asks for an administrator once.",
    emptyWatchRootsNotice:
      "Watching entire home folder (~/). Add folders to narrow where dit looks.",
    liveSettingsMenu: "Live › Settings › Link, Tempo & MIDI",
    hasMacPermissions: true,
    needsModifierMessage:
      "A shortcut needs ⌃, ⌥ or ⌘ held with the key, or it would fire while you type.",
    modifiers: {
      Ctrl: "⌃",
      Alt: "⌥",
      Shift: "⇧",
      Super: "⌘",
    },
  },
  windows: {
    appleShortcuts: false,
    credentialStoreInSentence: "Windows Credential Manager",
    credentialStoreDescription: "Windows Credential Manager",
    credentialStoreShort: "Windows Credential Manager",
    cliInstallDescription:
      "Installs dit into %LOCALAPPDATA%\\dit\\bin and adds it to your user PATH so a terminal can run it.",
    emptyWatchRootsNotice:
      "Watching entire home folder. Add folders to narrow where dit looks.",
    liveSettingsMenu: "Options › Settings › Link, Tempo & MIDI",
    hasMacPermissions: false,
    needsModifierMessage:
      "A shortcut needs Ctrl, Alt or Win held with the key, or it would fire while you type.",
    modifiers: {
      Ctrl: "Ctrl",
      Alt: "Alt",
      Shift: "Shift",
      Super: "Win",
    },
  },
  linux: {
    appleShortcuts: false,
    credentialStoreInSentence: "the system keyring",
    credentialStoreDescription: "the system keyring",
    credentialStoreShort: "system keyring",
    cliInstallDescription:
      "Links dit into ~/.local/bin so a terminal can run it.",
    emptyWatchRootsNotice:
      "Watching entire home folder (~/). Add folders to narrow where dit looks.",
    liveSettingsMenu: "Options › Settings › Link, Tempo & MIDI",
    hasMacPermissions: false,
    needsModifierMessage:
      "A shortcut needs Ctrl, Alt or Super held with the key, or it would fire while you type.",
    modifiers: {
      Ctrl: "Ctrl",
      Alt: "Alt",
      Shift: "Shift",
      Super: "Super",
    },
  },
};

/** Returns the platform descriptor for `platform`. */
export function platformMeta(platform: Platform): PlatformMeta {
  return PLATFORM_META[platform];
}

/** Keys paired with the primary modifier (`⌘` on macOS, `Ctrl+` on Windows & Linux). */
export type ModShortcutKey = "Enter" | "," | "O" | "[";

/** Formats a primary-modifier shortcut badge for display: `⌘↩` / `⌘,` on macOS, `Ctrl+Enter` / `Ctrl+,` elsewhere. */
export function formatModShortcut(
  key: ModShortcutKey,
  platform: Platform
): string {
  if (PLATFORM_META[platform].appleShortcuts) {
    return key === "Enter" ? "\u2318\u21a9" : `\u2318${key}`;
  }
  return `Ctrl+${key}`;
}

/** Formats `aria-keyshortcuts` for a primary-modifier binding (`Meta+Enter` on macOS, `Control+Enter` elsewhere). */
export function ariaModShortcut(
  key: ModShortcutKey,
  platform: Platform
): string {
  return PLATFORM_META[platform].appleShortcuts
    ? `Meta+${key}`
    : `Control+${key}`;
}

/**
 * Fallback OS detection from `navigator` for secondary windows (such as backfill) whose IPC payload does not carry
 * `Snapshot.host`. The panel itself always uses `snapshot.host.platform` from Rust.
 */
export function detectPlatform(
  nav: { platform?: string; userAgent?: string } | null = typeof navigator ===
  "undefined"
    ? null
    : navigator
): Platform {
  const hint = `${nav?.platform ?? ""} ${nav?.userAgent ?? ""}`;
  if (/win/i.test(hint)) return "windows";
  if (/linux|x11/i.test(hint)) return "linux";
  return "macos";
}

const PlatformContext = createContext<Platform>("macos");

/** Provides the host OS platform to screens and shared panel controls. */
export const PlatformProvider = PlatformContext.Provider;

/** Reads the host OS platform from the enclosing {@link PlatformProvider}. */
export function usePlatform(): Platform {
  return use(PlatformContext);
}
