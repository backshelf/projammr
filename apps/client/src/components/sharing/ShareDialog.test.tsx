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
const getShareOptionsMock = mock(async () => [] as unknown[]);
const updateSharelinkMock = mock();
const updateSharelinkTracksMock = mock();
const toastSuccess = mock();
const toastError = mock();

mock.module("@/actions/sharelinks", () => ({
  createSharelink: createSharelinkMock,
  getShareOptions: getShareOptionsMock,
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
  getShareOptionsMock.mockReset();
  getShareOptionsMock.mockImplementation(async () => []);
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

  it("disables snapshot save while options load, clears stale options on entity change, and surfaces load errors", async () => {
    let resolveEntity1!: (value: unknown[]) => void;
    let resolveEntity2!: (value: unknown[]) => void;
    getShareOptionsMock
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveEntity1 = resolve;
          })
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveEntity2 = resolve;
          })
      );

    const view = render(
      <SettingsProvider
        initial={effectiveSettings(
          { "project-sharing.shareKind": "snapshot" },
          "v1"
        )}
      >
        <ShareDialog
          entityType="track"
          entityId={1}
          open
          onOpenChange={() => {}}
        />
      </SettingsProvider>
    );

    // While entity 1's options are in flight, snapshot Save must be disabled.
    expect(
      (screen.getByRole("button", { name: "Create link" }) as HTMLButtonElement)
        .disabled
    ).toBe(true);

    await act(async () => {
      resolveEntity1([
        {
          id: 1,
          title: "Track One",
          audios: [
            {
              id: 101,
              version: 1,
              isPrimary: true,
              fileName: "one.wav",
            },
          ],
        },
      ]);
    });

    expect(
      (screen.getByRole("button", { name: "Create link" }) as HTMLButtonElement)
        .disabled
    ).toBe(false);
    expect(screen.getByText("Track One")).toBeTruthy();

    // Switching to entity 2 must immediately disable Save and clear entity 1's options.
    view.rerender(
      <SettingsProvider
        initial={effectiveSettings(
          { "project-sharing.shareKind": "snapshot" },
          "v1"
        )}
      >
        <ShareDialog
          entityType="track"
          entityId={2}
          open
          onOpenChange={() => {}}
        />
      </SettingsProvider>
    );

    expect(screen.queryByText("Track One")).toBeNull();

    expect(
      (screen.getByRole("button", { name: "Create link" }) as HTMLButtonElement)
        .disabled
    ).toBe(true);

    // If entity 2 fails to load options, show the error rather than "no audio to freeze".
    await act(async () => {
      resolveEntity2({ error: "Server unavailable", status: 503 } as never);
    });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Create link" }));
    });
    expect(createSharelinkMock).not.toHaveBeenCalled();
    expect(toastError).toHaveBeenCalledWith("Server unavailable");
  });

  it("inherits keyboard-aware dvh height bounds from POPUP instead of static vh", async () => {
    await mount({});

    const popup = document.body.querySelector<HTMLElement>(
      '[data-slot="dialog-content"]'
    )!;
    expect(popup.className).not.toContain("max-h-[85vh]");
    expect(popup.className).toContain(
      "top-[calc((100dvh-var(--keyboard,0px))/2)]"
    );
    expect(popup.className).toContain(
      "max-h-[min(85dvh,calc(100dvh-var(--keyboard,0px)-env(safe-area-inset-top)-2rem))]"
    );
  });
});
