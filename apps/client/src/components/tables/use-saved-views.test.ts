import { beforeEach, describe, expect, it, mock } from "bun:test";
import { renderHook } from "@testing-library/react";
import type { SavedView } from "@workspace/api/api";
import type { DefaultSavedViewMap } from "@/lib/default-saved-view";

const createSavedView = mock();
const deleteSavedView = mock();
const updateSavedView = mock();
const realMutations = await import("@/entities/mutations");
mock.module("@/entities/mutations", () => ({
  ...realMutations,
  createSavedView,
  deleteSavedView,
  updateSavedView,
}));

const mutate = mock();
mock.module("@/hooks/use-mutate", () => ({ useMutate: mock(() => mutate) }));

const toastError = mock();
const toastSuccess = mock();
mock.module("sonner", () => ({
  toast: { error: toastError, success: toastSuccess },
}));

let defaultSavedViews: DefaultSavedViewMap = {};
const writeUserSettings = mock(async () => ({}));
const realSettingsProvider = await import("@/lib/settings/provider");
mock.module("@/lib/settings/provider", () => ({
  ...realSettingsProvider,
  useSetting: mock(() => defaultSavedViews),
  useUserSettingsWrite: mock(() => writeUserSettings),
}));

const { useSavedViews } = await import("./use-saved-views");

const VIEWS = [{ id: 1, name: "Mixing" }] as unknown as SavedView[];

function setup(views = VIEWS, me = "user-1") {
  return renderHook(() => useSavedViews(12, "track", views, me)).result;
}

beforeEach(() => {
  for (const fn of [
    createSavedView,
    deleteSavedView,
    updateSavedView,
    mutate,
    toastError,
    toastSuccess,
    writeUserSettings,
  ])
    fn.mockReset();
  createSavedView.mockReturnValue("create-mutation");
  deleteSavedView.mockReturnValue("delete-mutation");
  updateSavedView.mockReturnValue("update-mutation");
  writeUserSettings.mockResolvedValue({});
  defaultSavedViews = {};
});

describe("useSavedViews", () => {
  it("runs save, delete, and share mutations and reports errors via toasts", async () => {
    mutate.mockResolvedValue({ id: 5 });
    expect(await setup().current.onSave("Mixing", "sort=title")).toBe(true);
    expect(createSavedView).toHaveBeenCalledWith(
      12,
      "track",
      "Mixing",
      "sort=title"
    );
    expect(toastSuccess).toHaveBeenCalledWith('Saved view "Mixing"');

    mutate.mockResolvedValue({ error: "Name already taken" });
    expect(await setup().current.onSave("Mixing", "sort=title")).toBe(false);
    expect(toastError).toHaveBeenCalledWith(
      "Failed to save view: Name already taken"
    );

    mutate.mockResolvedValue({});
    expect(await setup().current.onDelete(3)).toBe(true);
    expect(deleteSavedView).toHaveBeenCalledWith(12, 3);

    mutate.mockResolvedValue({ error: "Not the owner" });
    expect(await setup().current.onShare(3, true)).toBe(false);
    expect(updateSavedView).toHaveBeenCalledWith(12, 3, { shared: true });
    expect(toastError).toHaveBeenCalledWith(
      "Failed to update view: Not the owner"
    );
  });

  it("clears a stale defaultViewId once the view is gone, but preserves it while views are unloaded", () => {
    defaultSavedViews = { "12": { track: 404 } };
    const stale = renderHook(() => useSavedViews(12, "track", VIEWS, "user-1"));
    expect(stale.result.current.defaultViewId).toBeNull();
    expect(writeUserSettings).toHaveBeenCalledWith({
      "tables.defaultSavedView": {},
    });

    writeUserSettings.mockClear();
    defaultSavedViews = { "12": { track: 1 } };
    const unloaded = renderHook(() =>
      useSavedViews(12, "track", undefined, "user-1")
    );
    expect(unloaded.result.current.defaultViewId).toBe(1);
    expect(writeUserSettings).not.toHaveBeenCalled();
  });

  it("merges and removes this project/kind's default without clobbering other entries", async () => {
    defaultSavedViews = { "9": { track: 5 } };
    expect(await setup().current.onSetDefault(1)).toBe(true);
    expect(writeUserSettings).toHaveBeenCalledWith({
      "tables.defaultSavedView": { "9": { track: 5 }, "12": { track: 1 } },
    });

    defaultSavedViews = { "9": { track: 5 }, "12": { track: 1 } };
    expect(await setup().current.onClearDefault(1)).toBe(true);
    expect(writeUserSettings).toHaveBeenCalledWith({
      "tables.defaultSavedView": { "9": { track: 5 } },
    });
  });

  it("returns false and toasts when writing default view settings fails", async () => {
    writeUserSettings.mockRejectedValue(new Error("nope"));
    expect(await setup().current.onSetDefault(1)).toBe(false);
    expect(toastError).toHaveBeenCalledWith("Failed to set the default view");

    defaultSavedViews = { "12": { track: 1 } };
    expect(await setup().current.onClearDefault(1)).toBe(false);
    expect(toastError).toHaveBeenCalledWith("Failed to clear the default view");
  });
});
