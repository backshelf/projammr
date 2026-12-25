import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import { ProjectProvider } from "@/hooks/use-project-role";
import type { MemberRole } from "@workspace/api/api";
import { MotionProvider } from "@workspace/ui/components/motion-provider";

const toastSuccess = mock();
const toastError = mock();
mock.module("sonner", () => ({
  toast: { success: toastSuccess, error: toastError },
}));

let nextAsset = 100;
const uploadAsset = mock(async (file: File) => ({
  id: nextAsset++,
  name: file.name,
}));
mock.module("@/components/uploads/upload-client", () => ({
  uploadAsset,
  uploadLimit: mock(async () => ({ error: "" })),
}));

const attachAssetTo = mock<() => Promise<object>>(async () => ({}));
mock.module("@/actions/assets", () => ({
  attachAssetTo,
  deleteAsset: mock(),
  detachAssetFrom: mock(),
}));

let nextVersion = 3;
const linkTrackAudios = mock(async (_trackId: number, [assetId]: number[]) => {
  const version = nextVersion++;
  return {
    audios: [{ id: 1000 + version, assetId, version }],
    analysisJobIds: [],
  };
});
mock.module("@/actions/track-audios", () => ({
  linkTrackAudios,
  editTrackAudio: mock(),
}));

type Viewed = { id: number; isPrimary: boolean } | null;
let selected: Viewed = null;
let commentsOpen = false;
const setSelectedAudioId = mock((id: number) => {
  selected = { id, isPrimary: true };
});
mock.module("@/components/track-audio/TrackAudioContext", () => ({
  TrackAudioProvider: ({ children }: { children: React.ReactNode }) => children,
  useTrackAudio: () => ({ selected, commentsOpen, setSelectedAudioId }),
}));

const { PageDropGuard } = await import("@/components/uploads/page-drop");
const { VersionUploadsProvider } = await import("./VersionUploads");
const { useVersionUploads } = await import("./version-uploads-context");

const attachElsewhere = mock();
function Page() {
  const uploads = useVersionUploads();
  return (
    <>
      <p>{uploads ? "can upload" : "read only"}</p>
      <button
        onClick={() => uploads?.sortFiles([wav("stem")], attachElsewhere)}
      >
        Drop on attachments
      </button>
    </>
  );
}

const wav = (name: string, lastModified = 0) =>
  new File(["x"], `${name}.wav`, { type: "audio/wav", lastModified });

const view = (role: MemberRole = "editor") =>
  render(
    <MotionProvider>
      <ProjectProvider project={{ id: 1, name: "Demo", role }}>
        <VersionUploadsProvider trackId={7}>
          <Page />
        </VersionUploadsProvider>
        <PageDropGuard />
      </ProjectProvider>
    </MotionProvider>
  );

const pick = (files: File[]) =>
  act(async () => {
    fireEvent.change(screen.getByLabelText("Audio files for new versions"), {
      target: { files },
    });
  });

/** Lets files go on the page itself; true when the browser was kept off them. */
const dropOnPage = async (files: File[]) => {
  let handled = false;
  await act(async () => {
    const event = new Event("drop", { bubbles: true, cancelable: true });
    Object.assign(event, { dataTransfer: { types: ["Files"], files } });
    document.body.dispatchEvent(event);
    handled = event.defaultPrevented;
  });
  return handled;
};

beforeEach(() => {
  selected = { id: 2, isPrimary: true };
  commentsOpen = false;
  nextVersion = 3;
  nextAsset = 100;
});

afterEach(() => {
  cleanup();
  for (const fn of [
    toastSuccess,
    toastError,
    uploadAsset,
    attachAssetTo,
    linkTrackAudios,
    setSelectedAudioId,
    attachElsewhere,
  ]) {
    fn.mockClear();
  }
});

describe("VersionUploadsProvider", () => {
  it("makes a picked file the next version and moves the page to it", async () => {
    view();
    await pick([wav("mix")]);

    await waitFor(() => expect(setSelectedAudioId).toHaveBeenCalledWith(1003));
    expect(attachAssetTo).toHaveBeenCalledWith(100, "track", 7);
    expect(linkTrackAudios).toHaveBeenCalledWith(7, [100]);
    expect(toastSuccess.mock.calls[0]?.[0]).toBe("v3 added");
  });

  it("numbers several files in the order they were made", async () => {
    view();
    await pick([wav("later", 2000), wav("earlier", 1000)]);

    await waitFor(() => expect(linkTrackAudios).toHaveBeenCalledTimes(2));
    expect(uploadAsset.mock.calls.map(([file]) => file.name)).toEqual([
      "earlier.wav",
      "later.wav",
    ]);
  });

  it.each([
    ["an older version is being viewed", { id: 1, isPrimary: false }, false],
    ["a comment may be half written", { id: 2, isPrimary: true }, true],
  ])("stays put while %s", async (_when, viewed, open) => {
    selected = viewed;
    commentsOpen = open;
    view();
    await pick([wav("mix")]);

    await waitFor(() => expect(toastSuccess).toHaveBeenCalled());
    expect(setSelectedAudioId).not.toHaveBeenCalled();
    expect(toastSuccess.mock.calls[0]?.[1].action.label).toBe("View it");
  });

  it("does not attach twice when only the last step needs another go", async () => {
    attachAssetTo.mockResolvedValueOnce({
      error: "Already attached",
      status: 409,
    });
    view();
    await pick([wav("mix")]);
    await waitFor(() => expect(linkTrackAudios).toHaveBeenCalledTimes(1));
  });

  it("refuses a file that is not audio and names it", async () => {
    view();
    await pick([new File(["x"], "notes.txt"), wav("mix")]);
    expect(toastError.mock.calls[0]?.[0]).toContain("notes.txt");
    await waitFor(() => expect(uploadAsset).toHaveBeenCalledTimes(1));
  });

  it("takes one bounce dropped anywhere on the page as the next version", async () => {
    view();
    expect(await dropOnPage([wav("mix")])).toBe(true);
    await waitFor(() => expect(linkTrackAudios).toHaveBeenCalledTimes(1));
  });

  it("asks what several dropped files are, and keeps stems as attachments", async () => {
    view();
    await dropOnPage([wav("bass"), wav("drums")]);
    expect(uploadAsset).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.click(
        await screen.findByRole("button", { name: "Keep as attachments" })
      );
    });
    await waitFor(() => expect(attachAssetTo).toHaveBeenCalledTimes(2));
    expect(linkTrackAudios).not.toHaveBeenCalled();
  });

  it("asks about audio let go on the attachments too", async () => {
    view();
    fireEvent.click(screen.getByText("Drop on attachments"));
    await act(async () => {
      fireEvent.click(
        await screen.findByRole("button", { name: "Add as a new version" })
      );
    });
    await waitFor(() => expect(linkTrackAudios).toHaveBeenCalledTimes(1));
    expect(attachElsewhere).not.toHaveBeenCalled();
  });

  it("gives a viewer no way in, and still keeps the browser from opening the file", async () => {
    view("viewer");
    expect(screen.getByText("read only")).toBeTruthy();
    expect(await dropOnPage([wav("mix")])).toBe(true);
    expect(uploadAsset).not.toHaveBeenCalled();
  });
});
