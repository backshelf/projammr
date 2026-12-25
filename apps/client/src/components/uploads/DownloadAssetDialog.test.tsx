import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { partial } from "@workspace/test/fixture";
import { stubGlobal, unstubAllGlobals } from "@workspace/test/globals";
import type { Job } from "@workspace/api/api";
import * as clientApi from "@/lib/client-api";
import { LINGER_MS } from "@/components/jobs/jobs-poll";

const postConvert = mock(async () => ({
  data: { jobId: 42 },
  error: undefined,
}));
const getJob = mock(async (): Promise<Job> => {
  const finishedAt = new Date(Date.now() - LINGER_MS - 10_000).toISOString();
  return partial<Job>({
    id: 42,
    kind: "convert",
    status: "done",
    percent: 100,
    steps: [],
    stepIndex: null,
    stepPercent: null,
    queuePosition: null,
    label: "Converting audio",
    subjectLabel: "mix.wav",
    trackId: null,
    error: null,
    startedAt: finishedAt,
    finishedAt,
    result: {
      url: "assets/converted/mix.mp3",
      name: "mix.mp3",
    },
  });
});
const downloadBlobMock = mock();
const toastError = mock();

mock.module("@/lib/browser-api", () => ({
  browserApi: {
    POST: postConvert,
  },
}));
mock.module("@/lib/client-api", () => ({
  ...clientApi,
  clientGetJob: getJob,
}));
mock.module("@/components/jobs/JobsProvider", () => ({
  JobsProvider: ({ children }: { children: unknown }) => children,
  useJobsFinish: () => {},
  useJobsDrain: () => {},
  useJob: () => undefined,
  useJobsLoaded: () => true,
}));
mock.module("@/lib/download", () => ({
  downloadBlob: downloadBlobMock,
}));
mock.module("sonner", () => ({
  toast: Object.assign(mock(), { error: toastError }),
}));

const { DownloadAssetDialog } = await import("./DownloadAssetDialog");

afterEach(() => {
  cleanup();
  unstubAllGlobals();
  postConvert.mockClear();
  getJob.mockClear();
  downloadBlobMock.mockClear();
  toastError.mockClear();
});

describe("DownloadAssetDialog", () => {
  it("downloads a server-reused conversion job completed longer ago than LINGER_MS", async () => {
    const fetchMock = mock(
      async () => new Response("mp3-bytes", { status: 200 })
    );
    stubGlobal("fetch", fetchMock);
    const onOpenChange = mock();

    render(
      <DownloadAssetDialog
        assetId={7}
        assetPath="assets/mix.wav"
        fileName="mix.wav"
        open
        onOpenChange={onOpenChange}
      />
    );

    fireEvent.click(screen.getByRole("radio", { name: "Convert" }));
    fireEvent.click(screen.getByRole("button", { name: /Download MP3/i }));

    await waitFor(() => expect(getJob).toHaveBeenCalledWith(42));
    await waitFor(() => expect(downloadBlobMock).toHaveBeenCalledTimes(1));

    expect(fetchMock).toHaveBeenCalledWith(
      "/media/assets/converted/mix.mp3?download",
      { credentials: "include" }
    );
    expect(downloadBlobMock.mock.calls[0]?.[1]).toBe("mix.mp3");
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(toastError).not.toHaveBeenCalled();
  });

  it("ignores ActionError responses from direct job fallback without triggering a download", async () => {
    getJob.mockResolvedValueOnce({
      error: "Failed to load the job",
      status: 500,
    } as unknown as Job);

    render(
      <DownloadAssetDialog
        assetId={7}
        assetPath="assets/mix.wav"
        fileName="mix.wav"
        open
      />
    );

    fireEvent.click(screen.getByRole("radio", { name: "Convert" }));
    fireEvent.click(screen.getByRole("button", { name: /Download MP3/i }));

    await waitFor(() => expect(getJob).toHaveBeenCalledWith(42));
    expect(downloadBlobMock).not.toHaveBeenCalled();
  });

  it("downloads original asset via blob and closes on completion", async () => {
    const fetchMock = mock(
      async () => new Response("wav-bytes", { status: 200 })
    );
    stubGlobal("fetch", fetchMock);
    const onOpenChange = mock();

    render(
      <DownloadAssetDialog
        assetId={7}
        assetPath="assets/mix.wav"
        fileName="mix.wav"
        open
        onOpenChange={onOpenChange}
      />
    );

    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: /Download original/i })
      );
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(downloadBlobMock).toHaveBeenCalledTimes(1);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("keeps the submit control busy across convert POST and final blob download fetch", async () => {
    let resolvePost!: (value: {
      data: { jobId: number };
      error: undefined;
    }) => void;
    postConvert.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolvePost = resolve;
        })
    );

    let resolveFetch!: (res: Response) => void;
    const fetchMock = mock(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        })
    );
    stubGlobal("fetch", fetchMock);
    const onOpenChange = mock();

    render(
      <DownloadAssetDialog
        assetId={7}
        assetPath="assets/mix.wav"
        fileName="mix.wav"
        open
        onOpenChange={onOpenChange}
      />
    );

    fireEvent.click(screen.getByRole("radio", { name: "Convert" }));
    const btn = screen.getByRole("button", {
      name: /Download MP3/i,
    }) as HTMLButtonElement;
    expect(btn.disabled).toBe(false);

    // Busy during convert POST.
    fireEvent.click(btn);
    await waitFor(() => {
      expect(
        (
          screen.getByRole("button", {
            name: /Download MP3/i,
          }) as HTMLButtonElement
        ).disabled
      ).toBe(true);
    });

    await act(async () => {
      resolvePost({ data: { jobId: 42 }, error: undefined });
    });

    // Still busy while final blob download fetch is in flight.
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(
      (
        screen.getByRole("button", {
          name: /Download MP3/i,
        }) as HTMLButtonElement
      ).disabled
    ).toBe(true);

    await act(async () => {
      resolveFetch(new Response("mp3-bytes", { status: 200 }));
    });
    expect(downloadBlobMock).toHaveBeenCalledTimes(1);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
