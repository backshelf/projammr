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
