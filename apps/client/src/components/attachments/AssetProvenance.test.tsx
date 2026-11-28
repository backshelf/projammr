import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { stubGlobal } from "@workspace/test/globals";

const toastSuccess = mock();
const toastError = mock();
mock.module("sonner", () => ({
  toast: { success: toastSuccess, error: toastError },
}));

const { AssetProvenancePopover } = await import("./AssetProvenance");
type ProvenanceAsset = import("./AssetProvenance").ProvenanceAsset;

const FINGERPRINT = `1024:${"ab".repeat(20)}`;

const localFile: ProvenanceAsset = {
  id: 42,
  name: "bounce.wav",
  createdAt: "2026-03-01T10:00:00.000Z",
  localFilepath: "/Music/Bounces/bounce.wav",
  localFileCreatedAt: "2026-02-20T09:00:00.000Z",
  localFileUpdatedAt: "2026-02-21T09:00:00.000Z",
  localFileMachineName: "Studio Mac",
  fingerprint: FINGERPRINT,
};

const webUpload: ProvenanceAsset = {
  ...localFile,
  localFilepath: null,
  localFileCreatedAt: null,
  localFileUpdatedAt: null,
  localFileMachineName: null,
  fingerprint: null,
  uploadedBy: { id: "u1", name: "Mira", image: null },
};

afterEach(() => {
  cleanup();
  for (const fn of [toastSuccess, toastError]) fn.mockClear();
});

describe("AssetProvenancePopover", () => {
  const renderPopover = (asset: ProvenanceAsset) =>
    render(
      <AssetProvenancePopover asset={asset} open onOpenChange={() => {}}>
        <button type="button">tile</button>
      </AssetProvenancePopover>
    );

  it("offers Copy path only for local files, copying to clipboard and toasting", async () => {
    const { unmount } = renderPopover(webUpload);
    expect(await screen.findByText("UPLOADED BY MIRA")).toBeTruthy();
    expect(screen.queryByText("Copy path")).toBeNull();
    unmount();

    const writeText = mock(async () => {});
    stubGlobal("navigator", { clipboard: { writeText } });
    renderPopover(localFile);
    fireEvent.click(await screen.findByText("Copy path"));
    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Path copied")
    );
    expect(writeText).toHaveBeenCalledWith("/Music/Bounces/bounce.wav");
  });

  it("toasts an error when the path cannot be copied", async () => {
    stubGlobal("navigator", {
      clipboard: {
        writeText: mock(async () => {
          throw new Error("denied");
        }),
      },
    });
    renderPopover(localFile);
    fireEvent.click(await screen.findByText("Copy path"));
    await waitFor(() => expect(toastError).toHaveBeenCalled());
    expect(toastSuccess).not.toHaveBeenCalled();
  });
});
