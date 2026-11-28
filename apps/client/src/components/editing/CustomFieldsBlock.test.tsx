import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { customField } from "@/fields/custom-field-fixture";
import { MotionProvider } from "@workspace/ui/components/motion-provider";
import { defaultFormatters } from "@workspace/ui/lib/formatters";
import { afterEach, describe, expect, it, mock } from "bun:test";

const format = defaultFormatters("UTC");

const patchField = mock(async () => ({ id: 1 }));
mock.module("@/actions/patch-field", () => ({ patchField }));
mock.module("sonner", () => ({ toast: { error: mock() } }));

let mayEdit = true;
mock.module("@/hooks/use-project-role", () => ({
  useProjectRole: () => ({
    role: mayEdit ? "editor" : "viewer",
    can: () => mayEdit,
  }),
}));

const { CustomFieldsBlock } = await import("./CustomFieldsBlock");
const { default: InlinePropertyEditor } =
  await import("./InlinePropertyEditor");

afterEach(() => {
  cleanup();
  patchField.mockClear();
  mayEdit = true;
});

const field = customField;

const FIELDS = [
  field(1, "Mood", "select", [
    { id: "a1", label: "Dark" },
    { id: "b2", label: "Mellow" },
  ]),
  field(3, "Release date", "date"),
  field(4, "Cleared", "checkbox"),
  field(5, "Stems", "url"),
  field(6, "Notes", "text"),
];

function renderBlock(values: Record<string, string | number | boolean>) {
  return render(
    <CustomFieldsBlock
      fields={FIELDS}
      values={values}
      entityType="track"
      entityId={7}
      format={format}
    />,
    { wrapper: MotionProvider }
  );
}

describe("the rail's custom fields block", () => {
  it("shows a select value whose option was removed as the raw id", () => {
    renderBlock({ cf_1: "gone9" });
    expect(screen.getByRole("button", { name: /Edit Mood/ }).textContent).toBe(
      "gone9"
    );
  });

  it("saves an edit to the field's cf_ key and clears it when saved empty", async () => {
    const { unmount } = renderBlock({});
    fireEvent.click(screen.getByRole("button", { name: /Edit Notes/ }));
    fireEvent.change(screen.getByLabelText("Notes"), {
      target: { value: "comp the vocal" },
    });
    await act(async () => {
      fireEvent.keyDown(screen.getByLabelText("Notes"), { key: "Enter" });
    });
    expect(patchField).toHaveBeenCalledWith(
      "track",
      7,
      "cf_6",
      "comp the vocal"
    );
    unmount();

    patchField.mockClear();
    renderBlock({ cf_6: "old" });
    fireEvent.click(screen.getByRole("button", { name: /Edit Notes/ }));
    fireEvent.change(screen.getByLabelText("Notes"), { target: { value: "" } });
    await act(async () => {
      fireEvent.keyDown(screen.getByLabelText("Notes"), { key: "Enter" });
    });
    expect(patchField).toHaveBeenCalledWith("track", 7, "cf_6", null);
  });

  it("ticks a checkbox field in place", async () => {
    renderBlock({});
    await act(async () => {
      fireEvent.click(screen.getByRole("checkbox", { name: "Cleared" }));
    });
    expect(patchField).toHaveBeenCalledWith("track", 7, "cf_4", true);
  });

  it("saves a select field in one tap via ResponsivePicker", async () => {
    renderBlock({ cf_1: "b2" });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Edit Mood/ }));
    });
    await act(async () => {
      fireEvent.click(await screen.findByRole("option", { name: "Dark" }));
    });

    expect(patchField).toHaveBeenCalledWith("track", 7, "cf_1", "a1");
  });

  describe("for a viewer", () => {
    it("offers no edit controls and keeps checkboxes read-only without patching", async () => {
      mayEdit = false;
      renderBlock({
        cf_1: "b2",
        cf_3: "2026-11-06",
        cf_4: true,
        cf_5: "https://stems.example.com/neon-rain",
        cf_6: "comp the vocal",
      });
      expect(screen.queryByRole("button")).toBeNull();
      expect(screen.queryByRole("textbox")).toBeNull();
      expect(screen.queryByRole("combobox")).toBeNull();

      const box = screen.getByRole("checkbox", {
        name: "Cleared",
      }) as HTMLInputElement;
      expect(box.checked).toBe(true);
      expect(box.readOnly).toBe(true);
      await act(async () => {
        fireEvent.click(box);
      });
      expect(patchField).not.toHaveBeenCalled();
    });
  });

  it("does not show Clear on an unset select field or when clearable={false}", async () => {
    renderBlock({});

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Edit Mood/ }));
    });
    expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();

    cleanup();

    render(
      <MotionProvider>
        <InlinePropertyEditor
          label="Genre"
          value="ambient"
          type="select"
          entityType="track"
          entityId={7}
          fieldName="genre"
          clearable={false}
          options={[
            { value: "ambient", label: "Ambient" },
            { value: "techno", label: "Techno" },
          ]}
        />
      </MotionProvider>
    );

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Edit Genre/ }));
    });
    expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();
  });
});
