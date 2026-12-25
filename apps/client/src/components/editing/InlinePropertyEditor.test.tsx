import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import { MotionProvider } from "@workspace/ui/components/motion-provider";

const patchField = mock(async () => ({}) as unknown);
mock.module("@/actions/patch-field", () => ({ patchField }));
mock.module("sonner", () => ({ toast: { error: mock() } }));

const { ProjectProvider } = await import("@/hooks/use-project-role");
const { default: InlinePropertyEditor } =
  await import("./InlinePropertyEditor");

beforeEach(() => {
  patchField.mockClear();
});

afterEach(cleanup);

describe("InlinePropertyEditor checkbox", () => {
  it("wraps label text and checkbox in a 44px coarse label so tapping the label toggles it", async () => {
    render(
      <MotionProvider>
        <ProjectProvider project={{ id: 1, name: "Studio", role: "editor" }}>
          <InlinePropertyEditor
            label="MASTERED"
            value={false}
            type="checkbox"
            entityType="track"
            entityId={12}
            fieldName="cf_1"
          />
        </ProjectProvider>
      </MotionProvider>
    );

    const checkbox = screen.getByRole("checkbox", { name: "MASTERED" });
    const label = checkbox.closest("label");
    expect(label).not.toBeNull();
    expect(label?.classList.contains("coarse:min-h-11")).toBe(true);

    await act(async () => {
      fireEvent.click(screen.getByText("MASTERED"));
    });

    expect(patchField).toHaveBeenCalledWith("track", 12, "cf_1", true);
  });
});

describe("InlinePropertyEditor number", () => {
  it("uses text+decimal input and rejects invalid numbers via fieldKind without clearing the field", async () => {
    render(
      <MotionProvider>
        <ProjectProvider project={{ id: 1, name: "Studio", role: "editor" }}>
          <InlinePropertyEditor
            label="BPM"
            value={120}
            type="number"
            clearable
            entityType="track"
            entityId={12}
            fieldName="cf_2"
          />
        </ProjectProvider>
      </MotionProvider>
    );

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /120 — Edit BPM/i }));
    });

    const input = screen.getByLabelText("BPM") as HTMLInputElement;
    expect(input.type).toBe("text");
    expect(input.inputMode).toBe("decimal");

    fireEvent.change(input, { target: { value: "not-a-number" } });
    await act(async () => {
      fireEvent.keyDown(input, { key: "Enter" });
    });

    expect(patchField).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toBe("Must be a number");

    fireEvent.change(input, { target: { value: "128" } });
    await act(async () => {
      fireEvent.keyDown(input, { key: "Enter" });
    });

    expect(patchField).toHaveBeenCalledWith("track", 12, "cf_2", 128);
  });

  it("saves a valid draft on leaving the field and keeps an invalid one open with its error", async () => {
    render(
      <MotionProvider>
        <ProjectProvider project={{ id: 1, name: "Studio", role: "editor" }}>
          <InlinePropertyEditor
            label="BPM"
            value={120}
            type="number"
            clearable
            entityType="track"
            entityId={12}
            fieldName="cf_2"
          />
        </ProjectProvider>
      </MotionProvider>
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /120 — Edit BPM/i }));
    });
    const input = screen.getByLabelText("BPM") as HTMLInputElement;

    fireEvent.change(input, { target: { value: "fast" } });
    await act(async () => input.blur());
    expect(patchField).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toBe("Must be a number");
    expect(input.value).toBe("fast");

    fireEvent.change(input, { target: { value: "128" } });
    input.focus();
    await act(async () => input.blur());
    expect(patchField).toHaveBeenCalledWith("track", 12, "cf_2", 128);
  });
});

describe("InlinePropertyEditor empty", () => {
  it.each([
    ["ISRC", "Add ISRC"],
    ["RELEASE DATE", "Add release date"],
  ])("invites a value for %s as %s", (label, invitation) => {
    render(
      <MotionProvider>
        <ProjectProvider project={{ id: 1, name: "Studio", role: "editor" }}>
          <InlinePropertyEditor
            label={label}
            value={undefined}
            type="text"
            entityType="track"
            entityId={12}
            fieldName="isrc"
          />
        </ProjectProvider>
      </MotionProvider>
    );

    expect(screen.getByText(invitation)).toBeTruthy();
  });
});
