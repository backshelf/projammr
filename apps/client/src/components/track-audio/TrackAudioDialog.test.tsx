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
import type { CandidateAudio } from "@workspace/api/api";
import { stubGlobal, unstubAllGlobals } from "@workspace/test/globals";
import { MOBILE_BREAKPOINT } from "@workspace/ui/hooks/use-mobile";
import { afterEach, describe, expect, it, mock } from "bun:test";
import type { ReactNode } from "react";

const toastError = mock();
mock.module("sonner", () => ({
  toast: { success: mock(), error: toastError },
}));

const attachAssetTo = mock<
  (
    assetId: number,
    parentKind: string,
    parentId: number
  ) => Promise<{ ok: boolean } | { error: string; status?: number }>
>(async () => ({ ok: true }));
const deleteAsset = mock(async () => ({ ok: true }));
mock.module("@/actions/assets", () => ({
  attachAssetTo,
  deleteAsset,
}));

const candidate = {
  id: 42,
  name: "bounce.wav",
  size: 2048,
  createdAt: "2026-03-01T10:00:00.000Z",
  localFileCreatedAt: null,
  trackAudio: { id: 5, version: 2 },
} as unknown as CandidateAudio;

const getCandidateAudios = mock<
  (trackId: number) => Promise<CandidateAudio[] | { error: string }>
>(async () => [candidate]);
const linkTrackAudios = mock<
  (
    trackId: number,
    assetIds: number[]
  ) => Promise<{ analysisJobIds: number[] } | { error: string }>
>(async () => ({ analysisJobIds: [] as number[] }));
const unlinkTrackAudio = mock<
  (id: number) => Promise<{ ok: boolean } | { error: string }>
>(async () => ({ ok: true }));
mock.module("@/actions/track-audios", () => ({
  getCandidateAudios,
  linkTrackAudios,
  unlinkTrackAudio,
  setPrimaryTrackAudio: mock(),
  unpinPrimaryTrackAudio: mock(),
}));

let triggerUpload:
  | ((asset: {
      id: number;
      name: string;
    }) => Promise<number | { error: string } | undefined>)
  | null = null;
mock.module("@/components/uploads/FileUploader", () => ({
  FileUploader: ({
    onUploaded,
  }: {
    onUploaded?: (asset: {
      id: number;
      name: string;
    }) => Promise<number | { error: string } | undefined>;
  }) => {
    triggerUpload = onUploaded ?? null;
    return null;
  },
}));

const { TrackAudioDialog } = await import("./TrackAudioDialog");

afterEach(() => {
  cleanup();
  unstubAllGlobals();
  toastError.mockClear();
  attachAssetTo.mockReset();
  attachAssetTo.mockImplementation(async () => ({ ok: true }));
  deleteAsset.mockClear();
  getCandidateAudios.mockReset();
  getCandidateAudios.mockImplementation(async () => [candidate]);
  linkTrackAudios.mockReset();
  linkTrackAudios.mockImplementation(async () => ({ analysisJobIds: [] }));
  unlinkTrackAudio.mockReset();
  unlinkTrackAudio.mockImplementation(async () => ({ ok: true }));
  triggerUpload = null;
});

const withAudioVersionConfirm =
  (confirm: boolean) =>
  ({ children }: { children: ReactNode }) => (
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
      {children}
    </PoliciesProvider>
  );

async function renderDialog(confirm = true) {
  await act(async () => {
    render(
      <ProjectProvider project={{ id: 1, name: "Demo", role: "editor" }}>
        <TrackAudioDialog trackId={7} open onOpenChange={() => {}} />
      </ProjectProvider>,
      {
        wrapper: withAudioVersionConfirm(confirm),
      }
    );
  });
}

describe("TrackAudioDialog delete", () => {
  it("asks before deleting an audio file, naming the version that goes", async () => {
    await renderDialog();

    fireEvent.click(
      await screen.findByRole("button", { name: "Delete bounce.wav" })
    );

    const confirm = await screen.findByRole("alertdialog");
    expect(within(confirm).getByText("Delete bounce.wav?")).toBeTruthy();
    expect(
      within(confirm).getByText(
        "The file comes off everything it is attached to, and version 2 of this track goes with it."
      )
    ).toBeTruthy();
    expect(deleteAsset).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.click(
        within(confirm).getByRole("button", { name: "Delete file" })
      );
    });

    expect(deleteAsset).toHaveBeenCalledWith(42);
  });

  it("keeps the file when the confirm is cancelled", async () => {
    await renderDialog();

    fireEvent.click(
      await screen.findByRole("button", { name: "Delete bounce.wav" })
    );
    const confirm = await screen.findByRole("alertdialog");
    await act(async () => {
      fireEvent.click(within(confirm).getByRole("button", { name: "Cancel" }));
    });

    expect(deleteAsset).not.toHaveBeenCalled();
    // Cancelling the confirm leaves the dialog it sits in open.
    expect(screen.getByText("Track audios")).toBeTruthy();
  });

  it("deletes at once, unasked, when audio version confirms are off", async () => {
    await renderDialog(false);

    await act(async () => {
      fireEvent.click(
        await screen.findByRole("button", { name: "Delete bounce.wav" })
      );
    });

    expect(deleteAsset).toHaveBeenCalledWith(42);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("renders nothing and skips loading candidates for viewers", async () => {
    await act(async () => {
      render(
        <ProjectProvider project={{ id: 1, name: "Demo", role: "viewer" }}>
          <TrackAudioDialog trackId={7} open onOpenChange={() => {}} />
        </ProjectProvider>,
        { wrapper: withAudioVersionConfirm(true) }
      );
    });

    expect(screen.queryByText("Track audios")).toBeNull();
    expect(getCandidateAudios).not.toHaveBeenCalled();
  });
});

describe("TrackAudioDialog pending selections and partial unlink sync", () => {
  const secondCandidate = {
    id: 43,
    name: "rough.wav",
    size: 1024,
    createdAt: "2026-03-02T10:00:00.000Z",
    localFileCreatedAt: null,
    trackAudio: null,
  } as unknown as CandidateAudio;

  it("preserves pending checkbox toggles when uploading a new bounce", async () => {
    const uploadedCandidate = {
      id: 44,
      name: "new-mix.wav",
      size: 4096,
      createdAt: "2026-03-03T10:00:00.000Z",
      localFileCreatedAt: null,
      trackAudio: { id: 6, version: 3 },
    } as unknown as CandidateAudio;

    getCandidateAudios
      .mockResolvedValueOnce([candidate, secondCandidate])
      .mockResolvedValueOnce([candidate, secondCandidate, uploadedCandidate]);

    await renderDialog();

    // User checks the unlinked `rough.wav` and unchecks the linked `bounce.wav`.
    fireEvent.click(screen.getByRole("checkbox", { name: /rough\.wav/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /bounce\.wav/ }));

    expect(
      screen
        .getByRole("checkbox", { name: /rough\.wav/ })
        .getAttribute("aria-checked")
    ).toBe("true");
    expect(
      screen
        .getByRole("checkbox", { name: /bounce\.wav/ })
        .getAttribute("aria-checked")
    ).toBe("false");

    await act(async () => {
      await triggerUpload?.({ id: 44, name: "new-mix.wav" });
    });

    // Pending user toggles remain intact while the newly uploaded bounce is checked.
    expect(
      screen
        .getByRole("checkbox", { name: /rough\.wav/ })
        .getAttribute("aria-checked")
    ).toBe("true");
    expect(
      screen
        .getByRole("checkbox", { name: /bounce\.wav/ })
        .getAttribute("aria-checked")
    ).toBe("false");
    expect(
      screen
        .getByRole("checkbox", { name: /new-mix\.wav/ })
        .getAttribute("aria-checked")
    ).toBe("true");
  });

  it("reloads candidates after a partial unlink failure so retry does not re-unlink removed rows", async () => {
    const linkedSecond = {
      id: 43,
      name: "alt.wav",
      size: 1024,
      createdAt: "2026-03-02T10:00:00.000Z",
      localFileCreatedAt: null,
      trackAudio: { id: 6, version: 3 },
    } as unknown as CandidateAudio;

    // Initial load: both 43 (trackAudio 6) and 42 (trackAudio 5) are linked.
    // After partial unlink failure: 43 is already unlinked, 42 is still linked.
    getCandidateAudios
      .mockResolvedValueOnce([linkedSecond, candidate])
      .mockResolvedValueOnce([
        { ...linkedSecond, trackAudio: null },
        candidate,
      ]);

    // First unlink (trackAudio 6) succeeds; second unlink (trackAudio 5) fails; retry succeeds.
    unlinkTrackAudio
      .mockResolvedValueOnce({ ok: true })
      .mockResolvedValueOnce({ error: "Transient error" })
      .mockResolvedValueOnce({ ok: true });

    await renderDialog();

    fireEvent.click(screen.getByRole("checkbox", { name: /alt\.wav/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /bounce\.wav/ }));

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Save 0 versions/ }));
    });

    expect(unlinkTrackAudio).toHaveBeenCalledTimes(2);
    expect(toastError).toHaveBeenCalledWith(
      "Couldn't remove bounce.wav: Transient error"
    );
    expect(getCandidateAudios).toHaveBeenCalledTimes(2);

    // Retry must only unlink trackAudio 5 (not re-send already-unlinked trackAudio 6).
    unlinkTrackAudio.mockClear();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Save 0 versions/ }));
    });

    expect(unlinkTrackAudio).toHaveBeenCalledTimes(1);
    expect(unlinkTrackAudio).toHaveBeenCalledWith(5);
  });

  it("renders title tooltip on truncated candidate filenames", async () => {
    await renderDialog();
    const label = screen.getByText("bounce.wav");
    expect(label.getAttribute("title")).toBe("bounce.wav");
  });

  it("inherits keyboard-aware dvh bounds from POPUP and guards filter autoFocus on mobile", async () => {
    const stubViewport = (width: number) => {
      stubGlobal("innerWidth", width);
      stubGlobal("matchMedia", (query: string) => ({
        matches:
          query === `(width < ${MOBILE_BREAKPOINT}px)`
            ? width < MOBILE_BREAKPOINT
            : false,
        media: query,
        addEventListener() {},
        removeEventListener() {},
      }));
    };

    stubViewport(375);
    await renderDialog();

    const popup = document.body.querySelector<HTMLElement>(
      '[data-slot="dialog-content"]'
    )!;
    expect(popup.className).not.toContain("max-h-[80vh]");
    expect(popup.className).toContain(
      "top-[calc((100dvh-var(--keyboard,0px))/2)]"
    );
    expect(popup.className).toContain(
      "max-h-[min(85dvh,calc(100dvh-var(--keyboard,0px)-env(safe-area-inset-top)-2rem))]"
    );

    const mobileFilter = screen.getByPlaceholderText("Filter by filename");
    expect(document.activeElement).not.toBe(mobileFilter);

    cleanup();
    stubViewport(1024);
    await renderDialog();

    const desktopFilter = screen.getByPlaceholderText("Filter by filename");
    expect(document.activeElement).toBe(desktopFilter);
  });

  it("shows an inline error with Retry and disables filter and Save when candidate load fails", async () => {
    getCandidateAudios
      .mockResolvedValueOnce({ error: "Database unavailable" })
      .mockResolvedValueOnce([candidate]);

    await renderDialog();

    const alert = screen.getByRole("alert");
    expect(within(alert).getByText("Database unavailable")).toBeTruthy();
    expect(
      screen.queryByText(
        "No audio files on this track or its sessions yet. Upload one below."
      )
    ).toBeNull();

    const filterInput = screen.getByPlaceholderText(
      "Filter by filename"
    ) as HTMLInputElement;
    expect(filterInput.disabled).toBe(true);

    const saveBtn = screen.getByRole("button", {
      name: /Save 0 versions/,
    }) as HTMLButtonElement;
    expect(saveBtn.disabled).toBe(true);

    await act(async () => {
      fireEvent.click(within(alert).getByRole("button", { name: "Retry" }));
    });

    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("bounce.wav")).toBeTruthy();
    expect(filterInput.disabled).toBe(false);
    expect(
      (
        screen.getByRole("button", {
          name: /Save 1 version/,
        }) as HTMLButtonElement
      ).disabled
    ).toBe(false);
  });

  it("returns explicit error reasons from onUploaded and skips redundant attach on link retry", async () => {
    attachAssetTo
      .mockResolvedValueOnce({ error: "Storage busy" })
      .mockResolvedValueOnce({ ok: true });
    linkTrackAudios
      .mockResolvedValueOnce({ error: "Track locked" })
      .mockResolvedValueOnce({ analysisJobIds: [99] });

    await renderDialog();

    let firstOutcome: number | { error: string } | undefined;
    await act(async () => {
      firstOutcome = await triggerUpload?.({ id: 44, name: "new-mix.wav" });
    });
    expect(firstOutcome).toEqual({ error: "Storage busy" });
    expect(linkTrackAudios).not.toHaveBeenCalled();

    let secondOutcome: number | { error: string } | undefined;
    await act(async () => {
      secondOutcome = await triggerUpload?.({ id: 44, name: "new-mix.wav" });
    });
    expect(secondOutcome).toEqual({ error: "Track locked" });
    expect(attachAssetTo).toHaveBeenCalledTimes(2);
    expect(linkTrackAudios).toHaveBeenCalledTimes(1);

    let thirdOutcome: number | { error: string } | undefined;
    await act(async () => {
      thirdOutcome = await triggerUpload?.({ id: 44, name: "new-mix.wav" });
    });
    expect(thirdOutcome).toBe(99);
    expect(attachAssetTo).toHaveBeenCalledTimes(2);
    expect(linkTrackAudios).toHaveBeenCalledTimes(2);
  });

  it("stacks metadata below the filename below sm while preserving sm+ row layout and delete touch halo", async () => {
    await renderDialog();

    const filename = screen.getByText("bounce.wav");
    expect(filename.className).toContain("min-w-0");
    expect(filename.className).toContain("truncate");
    expect(filename.className).toContain("sm:flex-1");

    const rowContent = filename.parentElement!;
    expect(rowContent.className).toContain("flex-col");
    expect(rowContent.className).toContain("sm:flex-row");
    expect(rowContent.className).toContain("min-w-0");

    const deleteButton = screen.getByRole("button", {
      name: "Delete bounce.wav",
    });
    expect(deleteButton.getAttribute("data-size")).toBe("icon-sm");
    expect(deleteButton.className).toContain("coarse:after:-inset-2.5");
  });
});
