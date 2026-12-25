import {
  act,
  cleanup,
  fireEvent,
  render,
  waitFor,
} from "@testing-library/react";
import { stubGlobal, unstubAllGlobals } from "@workspace/test/globals";
import { MotionProvider } from "@workspace/ui/components/motion-provider";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import type { UploadPlan } from "./use-upload-queue";

const toastError = mock();
mock.module("sonner", () => ({
  toast: { success: mock(), error: toastError },
}));

const attachAssetTo = mock();
const deleteAsset = mock();
mock.module("@/actions/assets", () => ({
  attachAssetTo,
  deleteAsset,
  detachAssetFrom: mock(),
}));
mock.module("@/actions/track-audios", () => ({ linkTrackAudios: mock() }));
mock.module("@/components/music-player/player-hooks", () => ({
  usePlayerActions: () => ({
    playNow: mock(),
    playNext: mock(),
    enqueue: mock(),
  }),
}));
mock.module("@/components/deep-link/use-deep-link", () => ({
  useDeepLink: () => ({
    open: mock(),
    fallbackOpen: false,
    setFallbackOpen: () => {},
  }),
}));

const uploadAsset = mock();
const uploadLimit = mock();
mock.module("@/components/uploads/upload-client", () => ({
  uploadAsset,
  uploadImage: mock(),
  uploadLimit,
  tooBigMaximum: () => null,
}));

const refresh = mock();
mock.module("next/navigation", () => ({
  useRouter: () => ({ refresh, push: mock(), replace: mock() }),
  useParams: () => ({}),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));
mock.module("@/hooks/use-project-role", () => ({
  useProject: () => ({ id: 7 }),
  useProjectRole: () => ({ can: () => true }),
}));

const { FileUploader } = await import("./FileUploader");
const { UploadRows, useUploadQueue } = await import("./use-upload-queue");

/** A queue with a caller's own last step, as the version uploads have. */
function QueueHarness({ finish }: { finish: UploadPlan["finish"] }) {
  const queue = useUploadQueue(7);
  return (
    <MotionProvider>
      <input
        type="file"
        onChange={(event) =>
          void queue.upload([...event.target.files!], {
            finish,
            finishingLabel: "ADDING VERSION",
          })
        }
      />
      <UploadRows queue={queue} />
    </MotionProvider>
  );
}

/** Drives one file into the drop zone's input and waits for the row to show. */
async function drop(props: Parameters<typeof FileUploader>[0]) {
  const view = render(
    <MotionProvider>
      <FileUploader {...props} />
    </MotionProvider>
  );
  const input =
    view.container.querySelector<HTMLInputElement>("input[type=file]")!;
  const file = new File(["x"], "take.wav", { type: "audio/wav" });
  fireEvent.change(input, { target: { files: [file] } });
  await waitFor(() => expect(uploadAsset).toHaveBeenCalled());
  return view;
}

beforeEach(() => {
  uploadAsset.mockResolvedValue({ id: 5, name: "take.wav" });
  attachAssetTo.mockResolvedValue({});
});

afterEach(() => {
  cleanup();
  unstubAllGlobals();
  for (const fn of [
    toastError,
    attachAssetTo,
    uploadAsset,
    uploadLimit,
    refresh,
  ]) {
    fn.mockReset();
  }
});

describe("FileUploader hint", () => {
  const renderUploader = () =>
    render(
      <MotionProvider>
        <FileUploader />
      </MotionProvider>
    );

  it("prints the upload limit the server serves", async () => {
    uploadLimit.mockResolvedValue(40 * 1024 * 1024);
    const view = renderUploader();
    await waitFor(() =>
      expect(view.getByText("Up to 40 MB per file")).not.toBeNull()
    );
  });

  it("prints no limit when the server could not say", async () => {
    uploadLimit.mockResolvedValue({ error: "You are not signed in" });
    const view = renderUploader();
    await waitFor(() => expect(uploadLimit).toHaveBeenCalled());
    expect(view.queryByText(/per file/)).toBeNull();
  });

  it("shows touch-friendly prompt on coarse pointers and drag-and-click copy on fine pointers", () => {
    stubGlobal("matchMedia", (query: string) => ({
      matches: query === "(pointer: coarse)",
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    const coarseView = renderUploader();
    expect(coarseView.getByText("Tap to attach files")).not.toBeNull();
    expect(coarseView.queryByText(/or click to browse/)).toBeNull();
    cleanup();

    stubGlobal("matchMedia", (query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    const fineView = renderUploader();
    expect(fineView.queryByText("Tap to attach files")).toBeNull();
    expect(fineView.getByText(/or click to browse/)).not.toBeNull();
  });
});

describe("FileUploader attach", () => {
  it("attaches an uploaded file to its parent through attachAssetTo", async () => {
    await drop({ attachTo: "track", parentId: 3 });
    await waitFor(() =>
      expect(attachAssetTo).toHaveBeenCalledWith(5, "track", 3)
    );
    expect(refresh).not.toHaveBeenCalled();
  });

  it("refreshes once and attaches nothing when there is no attachTo", async () => {
    await drop({});
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(attachAssetTo).not.toHaveBeenCalled();
    expect(toastError).not.toHaveBeenCalled();
  });

  it("marks the row as an error and toasts when the attach fails", async () => {
    attachAssetTo.mockResolvedValue({ error: "nope" });
    const view = await drop({ attachTo: "project", parentId: 3 });
    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith("Failed to attach: nope")
    );
    await waitFor(() =>
      expect(view.container.querySelector("[data-state=error]")).not.toBeNull()
    );
  });

  it("marks the row as an error when the upload fails", async () => {
    uploadAsset.mockResolvedValue({ error: "too big" });
    const view = await drop({ attachTo: "project", parentId: 3 });
    await waitFor(() =>
      expect(view.container.querySelector("[data-state=error]")).not.toBeNull()
    );
    expect(attachAssetTo).not.toHaveBeenCalled();
  });

  it("exposes a file-specific accessible name on the upload progress Meter", async () => {
    let resolveUpload!: (value: { id: number; name: string }) => void;
    uploadAsset.mockImplementation(
      (
        _file: File,
        _projectId: number,
        onProgress?: (fraction: number) => void
      ) => {
        onProgress?.(0.45);
        return new Promise((resolve) => {
          resolveUpload = resolve;
        });
      }
    );

    const view = await drop({});
    const meter = await waitFor(() =>
      view.getByRole("progressbar", { name: "Uploading take.wav" })
    );
    expect(meter.getAttribute("aria-valuenow")).toBe("45");

    resolveUpload({ id: 5, name: "take.wav" });
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  });

  it("keeps a persistent polite live region and announces phase changes without percentage ticks", async () => {
    let reportProgress!: (fraction: number) => void;
    let resolveUpload!: (value: unknown) => void;
    uploadAsset.mockImplementation(
      (
        _file: File,
        _projectId: number,
        onProgress?: (fraction: number) => void
      ) => {
        reportProgress = onProgress!;
        return new Promise((resolve) => {
          resolveUpload = resolve;
        });
      }
    );

    const view = render(
      <MotionProvider>
        <FileUploader />
      </MotionProvider>
    );

    const status = view.getByRole("status");
    expect(status.getAttribute("aria-live")).toBe("polite");
    expect(status.textContent).toBe("");

    const input =
      view.container.querySelector<HTMLInputElement>("input[type=file]")!;
    const file = new File(["x"], "take.wav", { type: "audio/wav" });
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => expect(status.textContent).toBe("Uploading take.wav"));

    act(() => {
      reportProgress(0.25);
      reportProgress(0.75);
    });
    expect(status.textContent).toBe("Uploading take.wav");

    await act(async () => {
      resolveUpload({ id: 5, name: "take.wav" });
    });
    await waitFor(() => expect(status.textContent).toBe("Uploaded take.wav"));
    expect(view.getByRole("status")).toBe(status);
  });

  it("announces specific upload failures in the persistent live region", async () => {
    uploadAsset.mockResolvedValue({ error: "too big" });
    const view = await drop({ attachTo: "project", parentId: 3 });
    const status = view.getByRole("status");
    await waitFor(() => expect(status.textContent).toBe("take.wav: too big"));
  });

  it("displays the failure reason with Retry and Dismiss buttons and retries with the same File", async () => {
    uploadAsset
      .mockResolvedValueOnce({ error: "Network connection lost" })
      .mockResolvedValueOnce({ id: 5, name: "take.wav" });

    const view = render(
      <MotionProvider>
        <FileUploader />
      </MotionProvider>
    );
    const input =
      view.container.querySelector<HTMLInputElement>("input[type=file]")!;
    const inputClick = mock();
    input.click = inputClick;

    const file = new File(["x"], "take.wav", { type: "audio/wav" });
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() =>
      expect(view.getByText("Network connection lost")).not.toBeNull()
    );
    const retryBtn = view.getByRole("button", { name: "Retry" });
    const dismissBtn = view.getByRole("button", { name: "Dismiss" });
    expect(retryBtn.className).toContain("coarse:min-h-11");
    expect(dismissBtn.className).toContain("coarse:min-h-11");

    fireEvent.click(retryBtn);
    expect(inputClick).not.toHaveBeenCalled();

    await waitFor(() => expect(uploadAsset).toHaveBeenCalledTimes(2));
    expect(uploadAsset.mock.calls[1]?.[0]).toBe(file);
    await waitFor(() =>
      expect(view.container.querySelector("[data-state=done]")).not.toBeNull()
    );
  });

  it("removes the failed row on Dismiss without opening the file picker", async () => {
    uploadAsset.mockResolvedValue({ error: "Network connection lost" });
    const view = await drop({});
    const input =
      view.container.querySelector<HTMLInputElement>("input[type=file]")!;
    const inputClick = mock();
    input.click = inputClick;

    const dismissBtn = await waitFor(() =>
      view.getByRole("button", { name: "Dismiss" })
    );
    fireEvent.click(dismissBtn);

    expect(inputClick).not.toHaveBeenCalled();
    await waitFor(() => expect(view.queryByText("take.wav")).toBeNull());
  });

  it("holds the row until the last step settles, and retries only that step on failure", async () => {
    let resolveFirstAttach!: (value: { error: string }) => void;
    let resolveSecondAttach!: (value: undefined) => void;
    const finish = mock()
      .mockImplementationOnce(
        () =>
          new Promise<{ error: string }>((resolve) => {
            resolveFirstAttach = resolve;
          })
      )
      .mockImplementationOnce(
        () =>
          new Promise<undefined>((resolve) => {
            resolveSecondAttach = resolve;
          })
      );

    const view = render(<QueueHarness finish={finish} />);
    fireEvent.change(view.container.querySelector("input[type=file]")!, {
      target: { files: [new File(["x"], "take.wav", { type: "audio/wav" })] },
    });
    // The live region follows the row by one render, so its text is waited for.
    const status = view.getByRole("status");

    await waitFor(() =>
      expect(view.getByText("ADDING VERSION")).not.toBeNull()
    );
    expect(
      view.container.querySelector("[data-state=processing]")
    ).not.toBeNull();
    expect(view.container.querySelector("[data-state=done]")).toBeNull();
    await waitFor(() => expect(status.textContent).toBe("Attaching take.wav"));

    await act(async () => {
      resolveFirstAttach({ error: "Uploaded, but could not link to track" });
    });

    await waitFor(() =>
      expect(
        view.getByText("Uploaded, but could not link to track")
      ).not.toBeNull()
    );
    expect(view.container.querySelector("[data-state=error]")).not.toBeNull();
    expect(view.container.querySelector("[data-state=done]")).toBeNull();
    await waitFor(() =>
      expect(status.textContent).toBe(
        "take.wav: Uploaded, but could not link to track"
      )
    );

    fireEvent.click(view.getByRole("button", { name: "Retry" }));

    await waitFor(() => expect(finish).toHaveBeenCalledTimes(2));
    expect(uploadAsset).toHaveBeenCalledTimes(1);
    expect(finish.mock.calls[1]?.[0]).toEqual({ id: 5, name: "take.wav" });
    await waitFor(() =>
      expect(status.textContent).toBe("Retrying attach for take.wav")
    );

    await act(async () => {
      resolveSecondAttach(undefined);
    });
    await waitFor(() =>
      expect(view.container.querySelector("[data-state=done]")).not.toBeNull()
    );
    await waitFor(() => expect(status.textContent).toBe("Uploaded take.wav"));
  });

  it("retries attachAssetTo without re-uploading bytes when attachAssetTo fails", async () => {
    attachAssetTo
      .mockResolvedValueOnce({ error: "nope" })
      .mockResolvedValueOnce({ id: 5 });

    const view = await drop({ attachTo: "project", parentId: 3 });

    await waitFor(() => expect(view.getByText("nope")).not.toBeNull());
    expect(uploadAsset).toHaveBeenCalledTimes(1);

    fireEvent.click(view.getByRole("button", { name: "Retry" }));

    await waitFor(() => expect(attachAssetTo).toHaveBeenCalledTimes(2));
    expect(uploadAsset).toHaveBeenCalledTimes(1);
    expect(attachAssetTo.mock.calls[1]).toEqual([5, "project", 3]);
    await waitFor(() =>
      expect(view.container.querySelector("[data-state=done]")).not.toBeNull()
    );
  });
});
