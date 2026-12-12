import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { ApiDownloadLink } from "./ApiDownloadLink";

const downloadFromApiMock = mock();
const toastError = mock();

mock.module("@/lib/download", () => ({
  downloadFromApi: downloadFromApiMock,
}));

mock.module("sonner", () => ({
  toast: { error: toastError },
}));

afterEach(() => {
  cleanup();
  downloadFromApiMock.mockReset();
  toastError.mockReset();
});

describe("ApiDownloadLink", () => {
  it("keeps href and fallback download filename and fetches on click", async () => {
    downloadFromApiMock.mockResolvedValueOnce(undefined);
    render(
      <ApiDownloadLink
        href="/api/commits/41/set"
        fallbackFilename="Nightfall.als"
      >
        Download set
      </ApiDownloadLink>
    );

    const link = screen.getByRole("link", { name: "Download set" });
    expect(link.getAttribute("href")).toBe("/api/commits/41/set");
    expect(link.getAttribute("download")).toBe("Nightfall.als");

    fireEvent.click(link);

    await waitFor(() => {
      expect(downloadFromApiMock).toHaveBeenCalledWith(
        "/api/commits/41/set",
        "Nightfall.als"
      );
    });
    expect(toastError).not.toHaveBeenCalled();
  });

  it("shows a toast error instead of saving set.txt or archive.txt when the server fails", async () => {
    downloadFromApiMock.mockRejectedValueOnce(
      new Error("No set of this repository has a commit on main yet")
    );
    render(
      <ApiDownloadLink
        href="/api/repos/7/archive"
        fallbackFilename="MyRepo.zip"
      >
        Download repo
      </ApiDownloadLink>
    );

    fireEvent.click(screen.getByRole("link", { name: "Download repo" }));

    await waitFor(() => {
      expect(toastError).toHaveBeenCalledWith(
        "No set of this repository has a commit on main yet"
      );
    });
  });
});
