import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import type { ComponentProps } from "react";

mock.module("@/lib/browser-api", () => ({
  browserApi: { GET: mock(), PATCH: mock() },
}));

const createSharelinkMock = mock();
const optionsOf = (...tracks: unknown[]): unknown => ({ by: "Marlo", tracks });
const getShareOptionsMock = mock(async () => optionsOf());
const updateSharelinkMock = mock();
const updateSharelinkTracksMock = mock();
const copyTextMock = mock(async () => true);
const toastSuccess = mock();
const toastError = mock();

import * as copyTextProvider from "@/components/copy-text/CopyTextProvider";

mock.module("@/actions/sharelinks", () => ({
  getSharelink: mock(),
  listSharelinks: mock(async () => []),
  createSharelink: createSharelinkMock,
  getShareOptions: getShareOptionsMock,
  updateSharelink: updateSharelinkMock,
  updateSharelinkTracks: updateSharelinkTracksMock,
  convertSharelink: mock(),
  deleteSharelink: mock(),
  getShareComments: mock(),
  createShareComment: mock(),
  updateShareComment: mock(),
  deleteShareComment: mock(),
}));

mock.module("@/components/copy-text/CopyTextProvider", () => ({
  ...copyTextProvider,
  useCopyText: () => copyTextMock,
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
  getShareOptionsMock.mockImplementation(async () => optionsOf());
  updateSharelinkMock.mockReset();
  updateSharelinkTracksMock.mockReset();
  copyTextMock.mockReset();
  copyTextMock.mockImplementation(async () => true);
  toastSuccess.mockReset();
  toastError.mockReset();
});

const mount = async (
  settings: Record<string, unknown>,
  props: Partial<ComponentProps<typeof ShareDialog>> = {}
) => {
  await act(async () => {
    render(
      <SettingsProvider initial={effectiveSettings(settings, "v1")}>
        <ShareDialog
          entityType="track"
          entityId={1}
          open
          onOpenChange={() => {}}
          {...props}
        />
      </SettingsProvider>
    );
  });
};

const version = (id: number, isPrimary: boolean, teamComments: number) => ({
  id: 100 + id,
  version: id,
  isPrimary,
  fileName: `take-${id}.wav`,
  teamComments,
});

const press = (name: string) =>
  act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });

const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

/** What the last create call sent. */
const created = () =>
  (
    createSharelinkMock.mock.calls.at(-1) as [string, Record<string, unknown>]
  )[1];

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
    let resolveEntity1!: (value: unknown) => void;
    let resolveEntity2!: (value: unknown) => void;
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
      resolveEntity1(
        optionsOf({
          id: 1,
          title: "Track One",
          audios: [
            {
              id: 101,
              version: 1,
              isPrimary: true,
              fileName: "one.wav",
              teamComments: 0,
            },
          ],
        })
      );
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

  it("auto-copies the full share URL and shows copied toast when creating a link", async () => {
    const onOpenChange = mock();
    createSharelinkMock.mockResolvedValueOnce({
      token: "tok-abc123",
      shareType: "connected",
      entityType: "track",
      expiresAt: "9999-12-31T23:59:59.000Z",
      isCommentsPrivate: false,
      isDownloadsEnabled: false,
      tracks: [],
    });

    await act(async () => {
      render(
        <SettingsProvider initial={effectiveSettings({}, "v1")}>
          <ShareDialog
            entityType="track"
            entityId={1}
            open
            onOpenChange={onOpenChange}
          />
        </SettingsProvider>
      );
    });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Create link" }));
    });

    const expectedUrl = `${window.location.origin}/share/tok-abc123`;
    expect(copyTextMock).toHaveBeenCalledTimes(1);
    expect(copyTextMock).toHaveBeenCalledWith(expectedUrl);
    expect(toastSuccess).toHaveBeenCalledWith("Share link created and copied");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("closes and offers a working Copy link toast action when auto-copy is blocked", async () => {
    const onOpenChange = mock();
    copyTextMock.mockResolvedValueOnce(false);
    createSharelinkMock.mockResolvedValueOnce({
      token: "tok-blocked",
      shareType: "connected",
      entityType: "track",
      expiresAt: "9999-12-31T23:59:59.000Z",
      isCommentsPrivate: false,
      isDownloadsEnabled: false,
      tracks: [],
    });

    await act(async () => {
      render(
        <SettingsProvider initial={effectiveSettings({}, "v1")}>
          <ShareDialog
            entityType="track"
            entityId={1}
            open
            onOpenChange={onOpenChange}
          />
        </SettingsProvider>
      );
    });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Create link" }));
    });

    const expectedUrl = `${window.location.origin}/share/tok-blocked`;
    expect(copyTextMock).toHaveBeenCalledTimes(1);
    expect(copyTextMock).toHaveBeenCalledWith(expectedUrl);
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(toastSuccess).toHaveBeenCalledTimes(1);

    const [message, options] = toastSuccess.mock.calls[0] as [
      string,
      { action?: { label: string; onClick: () => void } },
    ];
    expect(message).toBe("Share link created");
    expect(options?.action?.label).toBe("Copy link");

    copyTextMock.mockResolvedValueOnce(true);
    options?.action?.onClick();
    expect(copyTextMock).toHaveBeenCalledTimes(2);
    expect(copyTextMock).toHaveBeenLastCalledWith(expectedUrl, {
      success: "Share link copied",
    });
  });

  it("keeps the team's comments hidden unless asked, and says how many there are", async () => {
    getShareOptionsMock.mockResolvedValue(
      optionsOf({
        id: 1,
        title: "Track One",
        position: null,
        audios: [version(2, false, 5), version(1, true, 3)],
      })
    );
    createSharelinkMock.mockResolvedValue({ token: "t" });
    await mount({});

    const shown = "Show the team's comments";
    expect(isChecked("switch", shown)).toBe(false);
    expect(screen.getByText(/^3 team comments .* hidden/)).toBeTruthy();
    fireEvent.click(screen.getByRole("switch", { name: shown }));
    expect(screen.getByText(/^3 team comments will be visible/)).toBeTruthy();
    await press("Create link");
    expect(created().showTeamComments).toBe(true);
  });

  it("tells the sharer whose music guests will read it as", async () => {
    await mount({});
    expect(screen.getByText(/They see it as by Marlo\./)).toBeTruthy();
  });

  it("opened from a version, starts as a snapshot of it and names it", async () => {
    getShareOptionsMock.mockResolvedValue(
      optionsOf({
        id: 1,
        title: "Track One",
        position: null,
        audios: [version(2, false, 0), version(1, true, 0)],
      })
    );
    createSharelinkMock.mockResolvedValue({ token: "t" });
    await mount({}, { version: { trackId: 1, trackAudioId: 102 } });

    expect(isChecked("radio", /^Snapshot/)).toBe(true);
    expect(screen.getByText("Sharing v2, take-2.wav")).toBeTruthy();
    await press("Create link");
    expect(createSharelinkMock.mock.calls[0]![0]).toBe("snapshot");
    expect(created().snapshotOverrides).toMatchObject({
      trackAudios: [{ id: 102 }],
    });
  });

  it("warns before sharing something with no audio, and still lets it be shared", async () => {
    createSharelinkMock.mockResolvedValue({ token: "t" });
    await mount({});
    expect(screen.getByText(/Guests will see an empty page/)).toBeTruthy();
    await press("Create link");
    expect(createSharelinkMock).toHaveBeenCalledTimes(1);
  });

  it("refuses a date that has passed, beside the field", async () => {
    await mount({ "project-sharing.shareExpiresDays": 14 });
    const field = screen.getByLabelText("Expiry date");
    expect(field.getAttribute("min")).toBe(daysFromToday(0));
    type("Expiry date", "2020-01-01");
    expect(screen.getByText(/That date has passed/)).toBeTruthy();
    await press("Create link");
    expect(createSharelinkMock).not.toHaveBeenCalled();

    type("Expiry date", daysFromToday(0));
    expect(screen.queryByText(/That date has passed/)).toBeNull();
  });

  it("asks for a password long enough to be one, and sends it with the private label", async () => {
    createSharelinkMock.mockResolvedValue({ token: "t" });
    await mount({});
    type("Who it is for", "Mia at the label");
    fireEvent.click(screen.getByRole("switch", { name: "Ask for a password" }));
    type("Link password", "short");
    await press("Create link");
    expect(createSharelinkMock).not.toHaveBeenCalled();
    expect(screen.getByText("Use at least 6 characters.")).toBeTruthy();

    type("Link password", "open sesame");
    await press("Create link");
    expect(created()).toMatchObject({
      label: "Mia at the label",
      password: "open sesame",
    });
  });

  it("edits an expired, locked link without touching its date or password", async () => {
    updateSharelinkMock.mockResolvedValue({ token: "tok" });
    await mount(
      {},
      {
        link: {
          token: "tok",
          shareType: "connected",
          entityType: "track",
          expiresAt: "2020-01-01T12:00:00.000Z",
          hasPassword: true,
          showTeamComments: false,
          isCommentsPrivate: false,
          isDownloadsEnabled: false,
          tracks: [],
        } as never,
      }
    );
    const saved = () =>
      updateSharelinkMock.mock.calls.at(-1)![1] as Record<string, unknown>;

    type("Who it is for", "Mia");
    await press("Save changes");
    expect(saved()).toMatchObject({ label: "Mia" });
    expect(saved()).not.toHaveProperty("expiresAt");
    expect(saved()).not.toHaveProperty("password");

    fireEvent.click(screen.getByRole("switch", { name: "Ask for a password" }));
    await press("Save changes");
    expect(saved().password).toBeNull();
  });

  it("updates an existing link without modifying the clipboard", async () => {
    const onOpenChange = mock();
    const existingLink = {
      token: "tok-existing",
      shareType: "connected" as const,
      entityType: "track" as const,
      title: null,
      description: "Initial note",
      expiresAt: "9999-12-31T23:59:59.000Z",
      isCommentsPrivate: false,
      isDownloadsEnabled: false,
      tracks: [],
    };
    updateSharelinkMock.mockResolvedValueOnce(existingLink);

    await act(async () => {
      render(
        <SettingsProvider initial={effectiveSettings({}, "v1")}>
          <ShareDialog
            entityType="track"
            entityId={1}
            link={existingLink as never}
            open
            onOpenChange={onOpenChange}
          />
        </SettingsProvider>
      );
    });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    });

    expect(updateSharelinkMock).toHaveBeenCalledTimes(1);
    expect(copyTextMock).not.toHaveBeenCalled();
    expect(toastSuccess).toHaveBeenCalledWith("Share link updated");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
