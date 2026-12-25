import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import { MotionProvider } from "@workspace/ui/components/motion-provider";

const patchField = mock(async () => ({ id: 1, title: "Updated" }));
mock.module("@/actions/patch-field", () => ({ patchField }));
mock.module("next/navigation", () => ({
  useRouter: () => ({ refresh: mock(), push: mock() }),
  usePathname: () => "/",
  useParams: () => ({}),
  useSearchParams: () => new URLSearchParams(),
}));

const { ProjectProvider } = await import("@/hooks/use-project-role");
const { default: InlineTitleEditor } = await import("./InlineTitleEditor");

const originalWidth = window.innerWidth;
function setViewportWidth(width: number) {
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    writable: true,
    value: width,
  });
}

beforeEach(() => {
  setViewportWidth(1024);
  patchField.mockClear();
});

afterEach(() => {
  cleanup();
  setViewportWidth(originalWidth);
});

function renderEditor() {
  return render(
    <MotionProvider>
      <ProjectProvider project={{ id: 1, name: "Studio", role: "editor" }}>
        <InlineTitleEditor
          value="Nightfall"
          entityType="track"
          entityId={4}
          fieldName="title"
        />
      </ProjectProvider>
    </MotionProvider>
  );
}

describe("InlineTitleEditor", () => {
  it("renders explicit touch Save and Cancel controls and skips autoFocus on mobile", async () => {
    setViewportWidth(390);
    renderEditor();

    fireEvent.click(screen.getByRole("button", { name: "Nightfall" }));

    const input = screen.getByLabelText("Title") as HTMLInputElement;
    expect(document.activeElement).not.toBe(input);

    const save = screen.getByRole("button", { name: "Save title" });
    const cancel = screen.getByRole("button", { name: "Cancel editing title" });
    expect(save.textContent).toBe("Save");
    expect(cancel.textContent).toBe("Cancel");

    fireEvent.change(input, { target: { value: "Daybreak" } });
    await act(async () => {
      fireEvent.click(save);
    });

    expect(patchField).toHaveBeenCalledWith("track", 4, "title", "Daybreak");
  });

  it("saves a changed title on leaving the editor, and reverts a blank one", async () => {
    renderEditor();
    const open = () => {
      fireEvent.click(screen.getByRole("button", { name: /Nightfall/ }));
      return screen.getByLabelText("Title") as HTMLInputElement;
    };

    let input = open();
    fireEvent.change(input, { target: { value: "" } });
    await act(async () => input.blur());
    expect(patchField).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByLabelText("Title")).toBeNull());

    input = open();
    fireEvent.change(input, { target: { value: "Daybreak" } });
    // Tabbing onto the editor's own Cancel is not leaving it.
    await act(async () =>
      screen.getByRole("button", { name: "Cancel editing title" }).focus()
    );
    expect(patchField).not.toHaveBeenCalled();
    input.focus();
    await act(async () => input.blur());
    expect(patchField).toHaveBeenCalledWith("track", 4, "title", "Daybreak");
  });

  it("does not save a cancelled draft when the closing editor loses focus", async () => {
    renderEditor();
    fireEvent.click(screen.getByRole("button", { name: "Nightfall" }));
    const input = screen.getByLabelText("Title") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "Daybreak" } });
    await act(async () => {
      fireEvent.keyDown(input, { key: "Escape" });
    });
    await act(async () => {
      fireEvent.blur(input);
    });
    expect(patchField).not.toHaveBeenCalled();
  });

  it("skips patchField on Enter when unchanged and stops Escape from reaching parent containers", async () => {
    const parentKeyDown = mock();
    render(
      <div onKeyDown={parentKeyDown}>
        <MotionProvider>
          <ProjectProvider project={{ id: 1, name: "Studio", role: "editor" }}>
            <InlineTitleEditor
              value="Nightfall"
              entityType="track"
              entityId={4}
              fieldName="title"
            />
          </ProjectProvider>
        </MotionProvider>
      </div>
    );

    fireEvent.click(screen.getByRole("button", { name: "Nightfall" }));
    const input = screen.getByLabelText("Title") as HTMLInputElement;
    await act(async () => {
      fireEvent.keyDown(input, { key: "Enter" });
    });
    expect(patchField).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(screen.queryByLabelText("Title")).toBeNull();
    });

    fireEvent.click(screen.getByRole("button", { name: "Nightfall" }));
    const reopened = screen.getByLabelText("Title") as HTMLInputElement;
    parentKeyDown.mockClear();
    await act(async () => {
      fireEvent.keyDown(reopened, { key: "Escape" });
    });
    await waitFor(() => {
      expect(screen.queryByLabelText("Title")).toBeNull();
    });
    expect(parentKeyDown).not.toHaveBeenCalled();
  });
});
