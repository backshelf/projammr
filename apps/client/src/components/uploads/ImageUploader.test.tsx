import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import { MotionProvider } from "@workspace/ui/components/motion-provider";

const removeImageFromParent = mock(async () => ({ ok: true }));
const setImageOnParent = mock(async () => ({ ok: true }));
mock.module("@/actions/images", () => ({
  removeImageFromParent,
  setImageOnParent,
}));

mock.module("next/image", () => ({
  default: ({ alt, src }: { alt: string; src: string }) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img alt={alt} src={src} />
  ),
}));

const uploadImage = mock();
mock.module("@/components/uploads/upload-client", () => ({
  uploadImage,
  uploadLimit: mock(async () => null),
}));
mock.module("sonner", () => ({
  toast: { success: mock(), error: mock() },
}));
let coarsePointer = true;
mock.module("@workspace/ui/hooks/use-coarse-pointer", () => ({
  useCoarsePointer: () => coarsePointer,
}));

const { ProjectProvider } = await import("@/hooks/use-project-role");
const { ImageUploader } = await import("./ImageUploader");

beforeEach(() => {
  coarsePointer = true;
  removeImageFromParent.mockClear();
  setImageOnParent.mockClear();
  setImageOnParent.mockResolvedValue({ ok: true });
  uploadImage.mockReset();
});

afterEach(cleanup);

describe("ImageUploader touch cover delete confirmation", () => {
  it("opens an AlertDialog before removing the cover on coarse pointers", async () => {
    render(
      <MotionProvider>
        <ProjectProvider project={{ id: 1, name: "Studio", role: "editor" }}>
          <ImageUploader
            kind="track"
            parentId={9}
            currentImage="img/cover.png"
          />
        </ProjectProvider>
      </MotionProvider>
    );

    fireEvent.click(screen.getByRole("button", { name: "Remove image" }));
    expect(removeImageFromParent).not.toHaveBeenCalled();

    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("Remove track cover?")).toBeTruthy();

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(removeImageFromParent).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Remove image" }));
    const confirmDialog = await screen.findByRole("alertdialog");
    await act(async () => {
      fireEvent.click(
        within(confirmDialog).getByRole("button", { name: "Remove" })
      );
    });

    expect(removeImageFromParent).toHaveBeenCalledWith("track", 9);
  });

  it("renders Replace and Remove as sibling buttons on fine pointers without nested interactive controls", async () => {
    coarsePointer = false;
    render(
      <MotionProvider>
        <ProjectProvider project={{ id: 1, name: "Studio", role: "editor" }}>
          <ImageUploader
            kind="track"
            parentId={9}
            currentImage="img/cover.png"
          />
        </ProjectProvider>
      </MotionProvider>
    );

    const replace = screen.getByRole("button", { name: "Replace track image" });
    const remove = screen.getByRole("button", { name: "Remove image" });
    expect(replace.contains(remove)).toBe(false);
    expect(remove.parentElement?.closest('[role="button"], button')).toBeNull();

    await act(async () => {
      fireEvent.click(remove);
    });
    expect(removeImageFromParent).toHaveBeenCalledWith("track", 9);
  });

  it("keeps Add cover visible on phone for empty sleeve variant", () => {
    render(
      <MotionProvider>
        <ProjectProvider project={{ id: 1, name: "Studio", role: "editor" }}>
          <ImageUploader kind="track" parentId={9} variant="sleeve" />
        </ProjectProvider>
      </MotionProvider>
    );

    const addCover = screen.getByText("Add cover");
    expect(addCover.classList.contains("phone:hidden")).toBe(false);
    // The button goes by the words on it.
    expect(screen.getByRole("button", { name: "Add cover" })).toBeTruthy();
  });

  it("opens an action sheet instead of overlapping a tiny remove button on coarse sleeve and thumb covers", async () => {
    const { unmount } = render(
      <MotionProvider>
        <ProjectProvider project={{ id: 1, name: "Studio", role: "editor" }}>
          <ImageUploader
            kind="track"
            parentId={9}
            currentImage="img/cover.png"
            variant="sleeve"
          />
        </ProjectProvider>
      </MotionProvider>
    );

    expect(
      screen.queryByRole("button", { name: "Remove track cover" })
    ).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Manage track cover" }));
    expect(
      await screen.findByRole("button", { name: "Replace cover" })
    ).toBeTruthy();
    const removeChoice = screen.getByRole("button", { name: "Remove cover" });

    fireEvent.click(removeChoice);
    const dialog = await screen.findByRole("alertdialog");
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));
    });
    expect(removeImageFromParent).toHaveBeenCalledWith("track", 9);

    unmount();
    removeImageFromParent.mockClear();

    render(
      <MotionProvider>
        <ProjectProvider project={{ id: 1, name: "Studio", role: "editor" }}>
          <ImageUploader
            kind="track"
            parentId={9}
            currentImage="img/cover.png"
            variant="thumb"
          />
        </ProjectProvider>
      </MotionProvider>
    );

    expect(
      screen.queryByRole("button", { name: "Remove track cover" })
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Manage track cover" }));
    expect(
      await screen.findByRole("button", { name: "Replace cover" })
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Remove cover" })).toBeTruthy();
  });

  it("requests ?w=256 for sleeve covers and keeps ?w=1024 for card previews", () => {
    for (const role of ["editor", "viewer"] as const) {
      const { container, unmount } = render(
        <MotionProvider>
          <ProjectProvider project={{ id: 1, name: "Studio", role }}>
            <ImageUploader
              kind="track"
              parentId={9}
              currentImage="images/cover.png"
              variant="sleeve"
            />
          </ProjectProvider>
        </MotionProvider>
      );
      expect(container.querySelector("img")?.getAttribute("src")).toBe(
        "/media/images/cover.png?w=256"
      );
      unmount();
    }

    const { container } = render(
      <MotionProvider>
        <ProjectProvider project={{ id: 1, name: "Studio", role: "editor" }}>
          <ImageUploader
            kind="track"
            parentId={9}
            currentImage="images/cover.png"
            variant="card"
          />
        </ProjectProvider>
      </MotionProvider>
    );
    expect(container.querySelector("img")?.getAttribute("src")).toBe(
      "/media/images/cover.png?w=1024"
    );
  });

  it("expands sleeve and thumb remove buttons to 24px on fine pointers without overflow-hidden clipping on thumb", () => {
    coarsePointer = false;
    const { unmount } = render(
      <MotionProvider>
        <ProjectProvider project={{ id: 1, name: "Studio", role: "editor" }}>
          <ImageUploader
            kind="track"
            parentId={9}
            currentImage="img/cover.png"
            variant="sleeve"
          />
        </ProjectProvider>
      </MotionProvider>
    );

    const sleeveRemove = screen.getByRole("button", {
      name: "Remove track cover",
    });
    expect(sleeveRemove.className).toContain("hit-target-24");
    expect(sleeveRemove.className).toContain("z-2");
    unmount();

    const { container } = render(
      <MotionProvider>
        <ProjectProvider project={{ id: 1, name: "Studio", role: "editor" }}>
          <ImageUploader
            kind="track"
            parentId={9}
            currentImage="img/cover.png"
            variant="thumb"
          />
        </ProjectProvider>
      </MotionProvider>
    );

    const thumbWrapper = container.querySelector(
      '[data-slot="rail-cover-uploader"]'
    );
    expect(thumbWrapper?.className).not.toContain("overflow-hidden");
    const thumbRemove = screen.getByRole("button", {
      name: "Remove track cover",
    });
    expect(thumbRemove.className).toContain("hit-target-24");
    expect(thumbRemove.className).toContain("z-2");
  });

  it("keeps a persistent polite live region and announces upload start, completion, and errors without percentage ticks", async () => {
    coarsePointer = false;
    let reportProgress!: (fraction: number) => void;
    let resolveUpload!: (value: unknown) => void;
    uploadImage.mockImplementation(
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
        <ProjectProvider project={{ id: 1, name: "Studio", role: "editor" }}>
          <ImageUploader kind="track" parentId={9} />
        </ProjectProvider>
      </MotionProvider>
    );

    const status = screen.getByRole("status");
    expect(status.getAttribute("aria-live")).toBe("polite");
    expect(status.textContent).toBe("");

    const input =
      view.container.querySelector<HTMLInputElement>("input[type=file]")!;
    const file = new File(["x"], "cover.png", { type: "image/png" });
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() =>
      expect(status.textContent).toBe("Uploading track image…")
    );

    act(() => {
      reportProgress(0.4);
      reportProgress(0.8);
    });
    expect(status.textContent).toBe("Uploading track image…");

    await act(async () => {
      resolveUpload({ id: 42 });
    });

    await waitFor(() =>
      expect(status.textContent).toBe("Uploaded track image")
    );
    expect(screen.getByRole("status")).toBe(status);

    uploadImage.mockResolvedValueOnce({ error: "unsupported format" });
    fireEvent.change(input, { target: { files: [file] } });
    await waitFor(() =>
      expect(status.textContent).toBe(
        "Failed to upload image: unsupported format"
      )
    );
  });

  it("mounts a single file input and one polite status region across fine-pointer sleeve, thumb, and card variants", () => {
    coarsePointer = false;
    for (const variant of ["sleeve", "thumb", "card"] as const) {
      for (const currentImage of [null, "img/cover.png"] as const) {
        const { container, unmount } = render(
          <MotionProvider>
            <ProjectProvider
              project={{ id: 1, name: "Studio", role: "editor" }}
            >
              <ImageUploader
                kind="track"
                parentId={9}
                variant={variant}
                currentImage={currentImage}
              />
            </ProjectProvider>
          </MotionProvider>
        );

        expect(container.querySelectorAll("input[type=file]").length).toBe(1);
        const statuses = screen.getAllByRole("status");
        expect(statuses.length).toBe(1);
        expect(statuses[0]?.getAttribute("aria-live")).toBe("polite");
        unmount();
      }
    }
  });
});
