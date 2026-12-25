import { APPEARANCE, type AppearanceValue } from "@workspace/ui/lib/appearance";

/** Where the desktop panel stores the user's ambient motion preference. */
const AMBIENT_STORAGE_KEY = "projammr-ambient";

/** Reads the persisted ambient preference, defaulting to `"on"` when absent or storage throws. */
export function readStoredAmbient(): AppearanceValue<"ambient"> {
  try {
    return localStorage.getItem(AMBIENT_STORAGE_KEY) === "off" ? "off" : "on";
  } catch {
    return "on";
  }
}

/** Mirrors the ambient preference onto `<html>` (`data-ambient="off"` when paused). */
export function applyAmbient(value: AppearanceValue<"ambient">): void {
  if (typeof document === "undefined") return;
  if (value === "off") {
    document.documentElement.setAttribute(APPEARANCE.ambient.attribute, "off");
  } else {
    document.documentElement.removeAttribute(APPEARANCE.ambient.attribute);
  }
}

/** Persists the desktop ambient preference (ignoring blocked storage) and mirrors it onto `<html>`. */
export function setStoredAmbient(value: AppearanceValue<"ambient">): void {
  try {
    localStorage.setItem(AMBIENT_STORAGE_KEY, value);
  } catch {
    // Blocked storage degrades to in-memory toggling for the current session.
  }
  applyAmbient(value);
}
