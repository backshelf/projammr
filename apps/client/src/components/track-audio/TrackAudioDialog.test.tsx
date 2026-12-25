import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { ProjectProvider } from "@/hooks/use-project-role";
import { DEFAULT_POLICIES } from "@/lib/policies/policies";
import { PoliciesProvider } from "@/lib/policies/provider";
import type { CandidateAudio, MemberRole } from "@workspace/api/api";
import { afterEach, describe, expect, it, mock } from "bun:test";

const toastError = mock();
const toastSuccess = mock();
mock.module("sonner", () => ({
  toast: { success: toastSuccess, error: toastError },
}));

const deleteAsset = mock(async () => ({ ok: true }));
mock.module("@/actions/assets", () => ({ deleteAsset, attachAssetTo: mock() }));
mock.module("@/lib/asset-queries", () => ({
  getAssetUses: async () => [
    { kind: "track", id: 9, title: "Other Song" },
    { kind: "collection", id: 2, title: "EP" },
  ],
}));

const version = (
  id: number,
  number: number,
  name: string,
  over: Partial<NonNullable<CandidateAudio["trackAudio"]>> = {}
) =>
  ({
    id: 40 + id,
    name,
    size: 2048,
    createdAt: "2026-03-01T10:00:00.000Z",
    localFileCreatedAt: null,
    trackAudio: {
      id,
      version: number,
      isPrimary: false,
      label: null,
      note: null,
      commentCount: 0,
      ...over,
    },
  }) as unknown as CandidateAudio;

const stem = {
  id: 90,
  name: "bass stem.wav",
  size: 1024,
  createdAt: "2026-03-02T10:00:00.000Z",
  localFileCreatedAt: null,
  trackAudio: null,
} as unknown as CandidateAudio;

const FILES = [
  version(1, 1, "rough.wav"),
  stem,
  version(5, 4, "bounce.wav", {
    commentCount: 6,
    isPrimary: true,
    label: "Vocal up",
  }),
];

const getCandidateAudios = mock<
  (trackId: number) => Promise<CandidateAudio[] | { error: string }>
>(async () => FILES);
const linkTrackAudios = mock(async (_trackId: number, assetIds: number[]) => ({
  audios: assetIds.map((assetId) => ({ assetId, version: 5 })),
  analysisJobIds: [],
}));
const unlinkTrackAudio = mock<
  (id: number) => Promise<{ ok: boolean } | { error: string }>
>(async () => ({ ok: true }));
const editTrackAudio = mock(async () => ({ ok: true }));
mock.module("@/actions/track-audios", () => ({
  getCandidateAudios,
  linkTrackAudios,
  unlinkTrackAudio,
  editTrackAudio,
}));

const { VersionUploadsContext } = await import("./version-uploads-context");
const { TrackAudioDialog } = await import("./TrackAudioDialog");

const uploadVersions = mock();
const onOpenChange = mock();

afterEach(() => {
  cleanup();
  for (const fn of [
    toastError,
    toastSuccess,
    deleteAsset,
    getCandidateAudios,
    linkTrackAudios,
    unlinkTrackAudio,
    editTrackAudio,
    uploadVersions,
    onOpenChange,
  ]) {
    fn.mockClear();
  }
});

async function renderDialog({
  confirm = true,
  role = "editor" as MemberRole,
} = {}) {
  await act(async () => {
    render(
      <PoliciesProvider
        policies={{
          ...DEFAULT_POLICIES,
          feedback: {
            ...DEFAULT_POLICIES.feedback,
            confirmDeletes: {
              ...DEFAULT_POLICIES.feedback.confirmDeletes,
              audioVersion: confirm,
            },
          },
        }}
      >
        <ProjectProvider project={{ id: 1, name: "Demo", role }}>
          <VersionUploadsContext
            value={{
              queue: {
                uploads: [],
                upload: mock(),
                retry: mock(),
                dismiss: mock(),
              },
              openPicker: mock(),
              uploadVersions,
              sortFiles: mock(),
              editWords: mock(),
            }}
          >
            <TrackAudioDialog trackId={7} open onOpenChange={onOpenChange} />
          </VersionUploadsContext>
        </ProjectProvider>
      </PoliciesProvider>
    );
  });
}

const press = (name: string | RegExp, role = "button") =>
  act(async () => {
    fireEvent.click(await screen.findByRole(role, { name }));
  });

const choose = async (menu: string, item: string) => {
  await press(menu);
  await press(item, "menuitem");
};

describe("TrackAudioDialog", () => {
  it("lists versions newest first under their own numbers, apart from the track's other audio", async () => {
    await renderDialog();

    const versions = within(screen.getByRole("list", { name: "Versions" }));
    expect(
      versions.getAllByRole("listitem").map((row) => row.textContent)
    ).toEqual([
      expect.stringContaining("v4bounce.wav"),
      expect.stringContaining("v1rough.wav"),
    ]);
    expect(versions.getByText("Vocal up")).toBeTruthy();
    expect(versions.queryByText("bass stem.wav")).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Save/ })).toBeNull();
  });

  it("removes a version only once a confirm has named it and its comments", async () => {
    await renderDialog();
    await choose("Actions for v4", "Remove version…");

    const confirm = await screen.findByRole("alertdialog");
    expect(within(confirm).getByText("Remove v4?")).toBeTruthy();
    expect(
      within(confirm).getByText(/Its 6 comments will be deleted/)
    ).toBeTruthy();
    expect(unlinkTrackAudio).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.click(
        within(confirm).getByRole("button", { name: "Remove version" })
      );
    });
    expect(unlinkTrackAudio).toHaveBeenCalledWith(5);
    expect(deleteAsset).not.toHaveBeenCalled();
    expect(toastSuccess).toHaveBeenCalledWith("v4 removed");
  });

  it("leaves the version alone when the confirm is cancelled", async () => {
    await renderDialog();
    await choose("Actions for v4", "Remove version…");
    const confirm = await screen.findByRole("alertdialog");
    await act(async () => {
      fireEvent.click(within(confirm).getByRole("button", { name: "Cancel" }));
    });

    expect(unlinkTrackAudio).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("deletes a file from a separate action that says which version goes with it", async () => {
    await renderDialog();
    await choose("Actions for v4", "Delete file…");

    const confirm = await screen.findByRole("alertdialog");
    expect(within(confirm).getByText("Delete bounce.wav?")).toBeTruthy();
    expect(
      within(confirm).getByText(/This is v4\. Its 6 comments will be deleted/)
    ).toBeTruthy();
    expect(confirm.textContent).toContain(
      "The file also comes off “Other Song” (track) and “EP” (collection)."
    );
    await act(async () => {
      fireEvent.click(
        within(confirm).getByRole("button", { name: "Delete file" })
      );
    });
    expect(deleteAsset).toHaveBeenCalledWith(45);
  });

  it("acts at once, unasked, when audio version confirms are off", async () => {
    await renderDialog({ confirm: false });
    await choose("Actions for v1", "Remove version…");

    expect(unlinkTrackAudio).toHaveBeenCalledWith(1);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("makes another file on the track a version in one press", async () => {
    await renderDialog();
    await press("Add as version: bass stem.wav");

    expect(linkTrackAudios).toHaveBeenCalledWith(7, [90]);
    expect(toastSuccess).toHaveBeenCalledWith("Added as v5");
    expect(getCandidateAudios).toHaveBeenCalledTimes(2);
  });

  it("says why a removal failed and keeps the version listed", async () => {
    unlinkTrackAudio.mockResolvedValueOnce({ error: "Track locked" });
    await renderDialog({ confirm: false });
    await choose("Actions for v1", "Remove version…");

    expect(toastError).toHaveBeenCalledWith("Couldn't remove v1: Track locked");
    expect(screen.getByText("rough.wav")).toBeTruthy();
  });

  it("saves a version's label and note", async () => {
    await renderDialog();
    await choose("Actions for v1", "Label and note…");

    fireEvent.change(await screen.findByLabelText("Label"), {
      target: { value: "Radio edit" },
    });
    fireEvent.change(screen.getByLabelText("Note"), {
      target: { value: "Shorter intro" },
    });
    await press("Save");
    expect(editTrackAudio).toHaveBeenCalledWith(1, {
      label: "Radio edit",
      note: "Shorter intro",
    });
  });

  it("hands dropped audio to the page as new versions and closes, so the page can show it", async () => {
    await renderDialog();
    const input = document.querySelector<HTMLInputElement>("input[type=file]")!;
    const file = new File(["x"], "mix 5.wav", { type: "audio/wav" });
    await act(async () => {
      fireEvent.change(input, { target: { files: [file] } });
    });

    expect(uploadVersions).toHaveBeenCalledWith([file]);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("shows why the list failed to load, and tries again", async () => {
    getCandidateAudios.mockResolvedValueOnce({ error: "Database unavailable" });
    await renderDialog();

    const alert = screen.getByRole("alert");
    expect(within(alert).getByText("Database unavailable")).toBeTruthy();
    await act(async () => {
      fireEvent.click(within(alert).getByRole("button", { name: "Retry" }));
    });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("bounce.wav")).toBeTruthy();
  });

  it("renders nothing and loads nothing for viewers", async () => {
    await renderDialog({ role: "viewer" });
    expect(screen.queryByText("Versions")).toBeNull();
    expect(getCandidateAudios).not.toHaveBeenCalled();
  });
});
