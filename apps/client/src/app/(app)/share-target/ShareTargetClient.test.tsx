import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { stubGlobal, unstubAllGlobals } from "@workspace/test/globals";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import type { ComponentProps } from "react";
import { IMAGE_CACHE, SHARE_TARGET_CACHE } from "@/lib/sw-classify";
import { clearImageCache } from "@/lib/sign-out";
import type { SharedPayload } from "./share-target-store";

const pushMock = mock();
mock.module("next/navigation", () => ({
  useRouter: () => ({ push: pushMock, replace: mock(), refresh: mock() }),
  redirect: mock(),
}));
mock.module("@/components/navigation/AppLink", () => ({
  AppLink: ({ children, ...props }: ComponentProps<"a">) => (
    <a {...props}>{children}</a>
  ),
}));
mock.module("sonner", () => ({
  toast: { success: mock(), error: mock() },
}));

const createTrackMock = mock(async (): Promise<unknown> => ({ id: 99 }));
const linkTrackAudiosMock = mock(async (): Promise<unknown> => ({ ok: true }));
const uploadAssetMock = mock(async (): Promise<unknown> => ({ id: 501 }));
const readSharedPayloadMock = mock(
  async (): Promise<SharedPayload | null> => null
);
const clearSharedPayloadMock = mock(async () => {});

mock.module("@/actions/tracks", () => ({ createTrack: createTrackMock }));
mock.module("@/actions/track-audios", () => ({
  linkTrackAudios: linkTrackAudiosMock,
}));
mock.module("@/components/uploads/upload-client", () => ({
  uploadAsset: uploadAssetMock,
}));
mock.module("@/lib/client-api", () => ({
  clientGetTrackSummaries: mock(async () => []),
}));
mock.module("@/lib/notes-client", () => ({
  createNoteClient: mock(async () => ({ data: { id: 1 } })),
}));
mock.module("./share-target-store", () => ({
  readSharedPayload: readSharedPayloadMock,
  clearSharedPayload: clearSharedPayloadMock,
}));

const { ShareTargetClient } = await import("./ShareTargetClient");

beforeEach(() => {
  pushMock.mockClear();
  createTrackMock.mockReset();
  createTrackMock.mockImplementation(async () => ({ id: 99 }));
  linkTrackAudiosMock.mockReset();
  linkTrackAudiosMock.mockImplementation(async () => ({ ok: true }));
  uploadAssetMock.mockReset();
  uploadAssetMock.mockImplementation(async () => ({ id: 501 }));
  readSharedPayloadMock.mockReset();
  clearSharedPayloadMock.mockClear();
});

afterEach(() => {
  cleanup();
  unstubAllGlobals();
});

describe("clearImageCache", () => {
  it("deletes both IMAGE_CACHE and SHARE_TARGET_CACHE", async () => {
    const deleteCache = mock(async () => true);
    stubGlobal("caches", { delete: deleteCache });

    await clearImageCache();

    expect(deleteCache).toHaveBeenCalledWith(IMAGE_CACHE);
    expect(deleteCache).toHaveBeenCalledWith(SHARE_TARGET_CACHE);
  });
});

describe("ShareTargetClient", () => {
  it("uploads assets before creating the track so failed uploads leave no orphan tracks", async () => {
    const audioFile = new File([new Uint8Array(2048)], "demo-take.wav", {
      type: "audio/wav",
    });
    readSharedPayloadMock.mockResolvedValue({
      title: "",
      text: "",
      url: "",
      files: [audioFile],
    });
    uploadAssetMock.mockResolvedValue({ error: "Upload failed", status: 500 });

    render(
      <ShareTargetClient
        projects={[{ id: 1, name: "Album" }]}
        defaultProjectId={1}
      />
    );

    const submit = await screen.findByRole("button", {
      name: "Create track & upload",
    });
    await act(async () => {
      fireEvent.click(submit);
    });

    expect(uploadAssetMock).toHaveBeenCalledTimes(1);
    expect(createTrackMock).not.toHaveBeenCalled();
  });

  it("renders a dedicated empty state when audio is shared with no editable projects and no note text", async () => {
    const audioFile = new File([new Uint8Array(1024)], "demo-take.wav", {
      type: "audio/wav",
    });
    readSharedPayloadMock.mockResolvedValue({
      title: "",
      text: "",
      url: "",
      files: [audioFile],
    });

    render(<ShareTargetClient projects={[]} defaultProjectId={null} />);

    await waitFor(() => {
      expect(screen.queryByRole("status")).toBeNull();
    });

    expect(screen.queryByRole("button", { name: "Save note" })).toBeNull();
    expect(screen.queryByLabelText("Note")).toBeNull();
    expect(screen.getByRole("button", { name: "Discard" })).not.toBeNull();
  });
});
