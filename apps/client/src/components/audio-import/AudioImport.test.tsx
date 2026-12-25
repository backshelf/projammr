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

const push = mock();
mock.module("next/navigation", () => ({
  useRouter: () => ({ push, refresh: mock() }),
}));
const toast = Object.assign(mock(), { success: mock(), error: mock() });
mock.module("sonner", () => ({ toast }));

const steps: string[] = [];
let nextId = 1;
const uploadAsset = mock(async (file: File): Promise<object> => {
  steps.push(`upload ${file.name}`);
  return { id: nextId++ };
});
mock.module("@/components/uploads/upload-client", () => ({ uploadAsset }));
const createTrack = mock(
  async ({ title }: { title: string }): Promise<object> => {
    steps.push(`create ${title}`);
    return { id: 50 + nextId++ };
  }
);
mock.module("@/actions/tracks", () => ({ createTrack }));
const linkTrackAudios = mock(
  async (trackId: number, assetIds: number[]): Promise<object> => {
    steps.push(`link ${assetIds.length} to ${trackId > 50 ? "it" : trackId}`);
    return { audios: [], analysisJobIds: [] };
  }
);
mock.module("@/actions/track-audios", () => ({ linkTrackAudios }));
const linkTracks = mock(async (_api: unknown, collectionId: number) => {
  steps.push(`collection ${collectionId}`);
  return { added: 1 };
});
mock.module("@/entities/collection/api", () => ({ linkTracks }));
mock.module("@/actions/projects", () => ({
  getCollectionSummaries: mock(async () => [
    { id: 3, title: "Album", archivedAt: null },
    { id: 4, title: "EP", archivedAt: null },
    { id: 5, title: "Shelved", archivedAt: "2026-09-01T00:00:00.000Z" },
  ]),
}));
mock.module("@/lib/client-api", () => ({
  clientGetTrackSummaries: mock(async () => [
    { id: 9, title: "Coast Road", archivedAt: null },
    { id: 10, title: "Put Away", archivedAt: "2026-09-01T00:00:00.000Z" },
  ]),
}));

const { PageDropGuard } = await import("@/components/uploads/page-drop");
const { AudioImportProvider, ImportAudioButton } =
  await import("./AudioImport");

const wav = (name: string) => new File(["x"], `${name}.wav`);

function view({
  role = "editor" as MemberRole,
  ...props
}: {
  role?: MemberRole;
  collectionId?: number;
  trackId?: number;
} = {}) {
  render(
    <MotionProvider>
      <ProjectProvider project={{ id: 1, name: "Demo", role }}>
        <AudioImportProvider projectId={1} {...props}>
          <ImportAudioButton />
        </AudioImportProvider>
        <PageDropGuard />
      </ProjectProvider>
    </MotionProvider>
  );
}

const pick = (files: File[]) =>
  act(async () => {
    fireEvent.change(screen.getByLabelText("Audio files to import"), {
      target: { files },
    });
  });
const press = (name: string | RegExp) =>
  act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });

beforeEach(() => {
  steps.length = 0;
  nextId = 1;
});
afterEach(() => {
  cleanup();
  for (const fn of [
    push,
    toast.success,
    toast.error,
    uploadAsset,
    createTrack,
    linkTrackAudios,
    linkTracks,
  ]) {
    fn.mockClear();
  }
});

describe("AudioImportProvider", () => {
  it("makes nothing until the review is confirmed, then a track per file in the page's collection", async () => {
    view({ collectionId: 3 });
    await pick([wav("One"), wav("Two")]);
    expect(steps).toEqual([]);

    fireEvent.change(screen.getByLabelText("Title for One.wav"), {
      target: { value: "Opening" },
    });
    await press("Create 2 tracks");

    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("Created 2 tracks")
    );
    expect(steps).toEqual([
      "upload One.wav",
      "create Opening",
      "collection 3",
      "link 1 to it",
      "upload Two.wav",
      "create Two",
      "collection 3",
      "link 1 to it",
    ]);
    expect(push).not.toHaveBeenCalled();
  });

  it("leaves archived tracks and collections out, save the one it was opened from", async () => {
    view({ collectionId: 5 });
    await pick([wav("One")]);
    const options = async (label: string) =>
      Array.from(
        (await screen.findByLabelText<HTMLSelectElement>(label)).options
      ).map((option) => option.textContent);
    expect(await options("Add to")).toEqual(["A new track", "Coast Road"]);
    expect(await options("Collection")).toEqual([
      "No collection",
      "Album",
      "EP",
      "Shelved (archived)",
    ]);
  });

  it("offers to put numbered files of one song in one track", async () => {
    view();
    await pick([wav("Song v1"), wav("Song v2"), wav("Other")]);
    expect(
      screen.getByRole("button", { name: "Create 2 tracks" })
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("checkbox"));
    expect(
      screen.getByRole("button", { name: "Create 3 tracks" })
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox"));
    await press("Leave out Other.wav");
    await press("Create 1 track");

    await waitFor(() => expect(push).toHaveBeenCalledTimes(1));
    expect(steps).toEqual([
      "upload Song v1.wav",
      "upload Song v2.wav",
      "create Song",
      "link 2 to it",
    ]);
  });

  it("carries on from where a failed import stopped, without a second track", async () => {
    view();
    await pick([wav("One")]);
    linkTrackAudios.mockResolvedValueOnce({ error: "Track locked" });
    await press("Create 1 track");
    expect((await screen.findByRole("alert")).textContent).toBe("Track locked");

    await press("Try again");
    await waitFor(() => expect(push).toHaveBeenCalledTimes(1));
    expect(uploadAsset).toHaveBeenCalledTimes(1);
    expect(createTrack).toHaveBeenCalledTimes(1);
  });

  it("leaves no empty track behind when the upload fails", async () => {
    view();
    await pick([wav("One")]);
    uploadAsset.mockResolvedValueOnce({ error: "Connection lost" });
    await press("Create 1 track");
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Connection lost"
    );
    expect(createTrack).not.toHaveBeenCalled();
  });

  it("offers one file to the track whose page it was picked on", async () => {
    view({ trackId: 9 });
    await pick([wav("One")]);
    await press("Add version");

    await waitFor(() =>
      expect(push).toHaveBeenCalledWith("/project/1/track/9")
    );
    expect(steps).toEqual(["upload One.wav", "link 1 to 9"]);
  });

  it("reviews files dropped on the page, and refuses what is not audio", async () => {
    view();
    await act(async () => {
      const event = new Event("drop", { bubbles: true, cancelable: true });
      Object.assign(event, {
        dataTransfer: {
          types: ["Files"],
          files: [wav("One"), new File(["x"], "notes.txt")],
        },
      });
      document.body.dispatchEvent(event);
    });
    expect(screen.getByLabelText("Title for One.wav")).toBeTruthy();
    expect(toast.error.mock.calls[0]?.[0]).toContain("notes.txt");
  });

  it("gives a viewer no button and no picker", () => {
    view({ role: "viewer" });
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByLabelText("Audio files to import")).toBeNull();
  });
});
