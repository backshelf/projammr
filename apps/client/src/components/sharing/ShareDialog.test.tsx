import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

mock.module("@/lib/browser-api", () => ({
  browserApi: { GET: mock(), PATCH: mock() },
}));

const createSharelinkMock = mock();
const updateSharelinkMock = mock();
const updateSharelinkTracksMock = mock();
const toastSuccess = mock();
const toastError = mock();

mock.module("@/actions/sharelinks", () => ({
  createSharelink: createSharelinkMock,
  getShareOptions: mock(async () => []),
  updateSharelink: updateSharelinkMock,
  updateSharelinkTracks: updateSharelinkTracksMock,
}));

mock.module("sonner", () => ({
  toast: { success: toastSuccess, error: toastError },
}));

const { ShareDialog } = await import("./ShareDialog");
const { SettingsProvider } = await import("@/lib/settings/provider");
const { effectiveSettings } = await import("@/lib/settings/effective");
const { toDateInputValue } = await import("@/lib/share-links");

afterEach(() => {
  cleanup();
  createSharelinkMock.mockReset();
  updateSharelinkMock.mockReset();
  updateSharelinkTracksMock.mockReset();
  toastSuccess.mockReset();
  toastError.mockReset();
});

const mount = async (settings: Record<string, unknown>) => {
  await act(async () => {
    render(
      <SettingsProvider initial={effectiveSettings(settings, "v1")}>
        <ShareDialog
          entityType="track"
          entityId={1}
          open
          onOpenChange={() => {}}
        />
      </SettingsProvider>
    );
  });
};

const isChecked = (role: "radio" | "switch", name: string | RegExp) =>
  screen.getByRole(role, { name }).getAttribute("aria-checked") === "true" ||
  (screen.getByRole(role, { name }) as HTMLInputElement).checked === true;

const daysFromToday = (days: number) => {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return toDateInputValue(date.toISOString());
};

describe("ShareDialog new link", () => {
  it("starts from the project's kind, expiry, comment privacy and downloads", async () => {
    await mount({
      "project-sharing.shareKind": "snapshot",
      "project-sharing.shareExpiresDays": 14,
      "project-sharing.shareCommentPrivacy": "private",
      "project-sharing.shareDownloads": true,
    });

    expect(isChecked("radio", /^Snapshot/)).toBe(true);
    expect(isChecked("switch", "Stops working")).toBe(true);
    expect(
      (screen.getByLabelText("Expiry date") as HTMLInputElement).value
    ).toBe(daysFromToday(14));
    expect(isChecked("switch", /private/i)).toBe(true);
    expect(isChecked("switch", /download/i)).toBe(true);
  });

  it("never expires when the project's links never expire", async () => {
    await mount({ "project-sharing.shareExpiresDays": null });

    expect(isChecked("switch", "Stops working")).toBe(false);
    expect(isChecked("radio", /^Current version/)).toBe(true);
  });

  it("validates cleared expiry dates without throwing or locking Save, and unlocks Save if commit rejects", async () => {
    await mount({ "project-sharing.shareExpiresDays": 14 });

    const dateInput = screen.getByLabelText("Expiry date") as HTMLInputElement;
    fireEvent.change(dateInput, { target: { value: "" } });

    const submit = screen.getByRole("button", { name: "Create link" });
    await act(async () => {
      fireEvent.click(submit);
    });

    expect(createSharelinkMock).not.toHaveBeenCalled();
    expect(toastError).toHaveBeenCalledTimes(1);
    expect(
      (screen.getByRole("button", { name: "Create link" }) as HTMLButtonElement)
        .disabled
    ).toBe(false);

    // Restoring a valid date and hitting a thrown commit error must still unlock Save.
    fireEvent.change(dateInput, { target: { value: daysFromToday(14) } });
    createSharelinkMock.mockRejectedValueOnce(new Error("Network error"));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Create link" }));
    });

    expect(createSharelinkMock).toHaveBeenCalledTimes(1);
    expect(
      (screen.getByRole("button", { name: "Create link" }) as HTMLButtonElement)
        .disabled
    ).toBe(false);
  });
});
