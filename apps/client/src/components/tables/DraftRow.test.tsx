import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

import { DraftCardForm, DraftRow, type NewRowConfig } from "./DraftRow";
import type { CoercedDraft } from "./new-row";
import { scaleLevel } from "@/fields/priority-fixture";

afterEach(cleanup);

const setup = ({
  fields,
  columnIds,
  onCreate = mock<NewRowConfig["onCreate"]>(async () => true),
  defaults,
  ...props
}: {
  fields: NewRowConfig["fields"];
  defaults?: NewRowConfig["defaults"];
  columnIds?: string[];
  onCreate?: NewRowConfig["onCreate"];
  initialValues?: CoercedDraft;
  lockedFields?: string[];
  autoFocus?: boolean;
  onCancel?: () => void;
}) => {
  render(
    <table>
      <tbody>
        <DraftRow
          config={{ fields, onCreate, defaults }}
          columnIds={columnIds ?? Object.keys(fields)}
          {...props}
        />
      </tbody>
    </table>
  );
  return { onCreate };
};

const createButton = () => screen.getByRole("button", { name: "Create row" });
const create = () => act(async () => createButton().click());

describe("DraftRow", () => {
  it("seeds editable defaults, respects clearing them, and resets to defaults after create", async () => {
    const { onCreate } = setup({
      fields: { title: { type: "text" }, artists: { type: "list" } },
      defaults: { title: "Untitled", artists: "Ana, Bo" },
    });
    const [title, artists] = screen.getAllByRole(
      "textbox"
    ) as HTMLInputElement[];
    expect(artists!.value).toBe("Ana, Bo");

    fireEvent.change(title!, { target: { value: "Song" } });
    fireEvent.change(artists!, { target: { value: "" } });
    await create();

    expect(onCreate).toHaveBeenCalledWith({ title: "Song", artists: [] });
    expect(title!.value).toBe("Untitled");
    expect(artists!.value).toBe("Ana, Bo");
  });

  it("lets a locked group seed override a default and keeps the field inert", async () => {
    const { onCreate } = setup({
      fields: { title: { type: "text" }, collection: { type: "number" } },
      defaults: { collection: "9", title: "Untitled" },
      initialValues: { collection: 5 },
      lockedFields: ["collection"],
    });
    const [, collection] = screen.getAllByRole("textbox") as HTMLInputElement[];
    expect(collection!.value).toBe("5");
    expect(collection!.closest("[inert]")).not.toBeNull();

    await create();

    expect(onCreate).toHaveBeenCalledWith({ title: "Untitled", collection: 5 });
  });

  it("focuses the first unlocked field only when opened with autoFocus", () => {
    setup({ fields: { title: { type: "text" } } });
    expect(document.activeElement).toBe(document.body);
    cleanup();

    setup({
      fields: { collection: { type: "number" }, title: { type: "text" } },
      initialValues: { collection: 5 },
      lockedFields: ["collection"],
      autoFocus: true,
    });
    const [, title] = screen.getAllByRole("textbox");
    expect(document.activeElement).toBe(title!);
  });

  it("submits parsed values on Enter including checkboxes", async () => {
    const { onCreate } = setup({
      fields: {
        title: { type: "text", required: true },
        bpm: { type: "number" },
        mastered: { type: "checkbox" },
      },
    });
    const [title, bpm] = screen.getAllByRole("textbox") as HTMLInputElement[];
    fireEvent.change(title!, { target: { value: "  Song " } });
    fireEvent.change(bpm!, { target: { value: "120" } });
    fireEvent.click(screen.getByRole("checkbox"));
    await act(async () => {
      fireEvent.keyDown(title!, { key: "Enter" });
    });
    expect(onCreate).toHaveBeenCalledWith({
      title: "Song",
      bpm: 120,
      mastered: true,
    });
  });

  it("blocks invalid or empty required fields with an alert and clears the error on edit", async () => {
    const { onCreate } = setup({
      fields: {
        title: { type: "text", required: true },
        bpm: { type: "number", required: true },
      },
    });
    const [, bpm] = screen.getAllByRole("textbox") as HTMLInputElement[];

    await create();
    expect(onCreate).not.toHaveBeenCalled();
    expect(screen.getAllByRole("alert")[0]?.textContent).toBe("Required");

    fireEvent.change(bpm!, { target: { value: "fast" } });
    await create();
    expect(bpm!.getAttribute("aria-invalid")).toBe("true");
    expect(
      screen
        .getAllByRole("alert")
        .some((a) => a.textContent === "Must be a number")
    ).toBe(true);

    fireEvent.change(bpm!, { target: { value: "120" } });
    expect(bpm!.getAttribute("aria-invalid")).toBeNull();
  });

  it("cancels on Escape", () => {
    const onCancel = mock();
    setup({ fields: { title: { type: "text" } }, onCancel });
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Escape" });
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("clears and holds focus while a row saves, so the next title is typed into it", async () => {
    const finish: ((ok: boolean) => void)[] = [];
    const onCreate = mock<NewRowConfig["onCreate"]>(
      () => new Promise<boolean>((resolve) => finish.push(resolve))
    );
    setup({
      fields: {
        title: { type: "text", required: true },
        artists: { type: "list" },
      },
      onCreate,
      autoFocus: true,
    });
    const [title, artists] = screen.getAllByRole(
      "textbox"
    ) as HTMLInputElement[];

    fireEvent.change(title!, { target: { value: "Longshore" } });
    artists!.focus();
    await act(async () => {
      fireEvent.keyDown(artists!, { key: "Enter" });
    });
    expect(document.activeElement).toBe(title!);
    expect(title!.value).toBe("");
    expect(title!.closest("[inert]")).toBeNull();

    // Typed and submitted before the first save settles: queued, not dropped.
    fireEvent.change(title!, { target: { value: "Lifeguard" } });
    await act(async () => {
      fireEvent.keyDown(title!, { key: "Enter" });
    });
    expect(onCreate).toHaveBeenCalledTimes(1);

    await act(async () => finish[0]!(true));
    expect(onCreate).toHaveBeenCalledTimes(2);
    expect(onCreate.mock.calls.map(([draft]) => draft.title)).toEqual([
      "Longshore",
      "Lifeguard",
    ]);
    await act(async () => finish[1]!(true));
    expect(document.activeElement).toBe(title!);
  });

  it("puts a failed row's values back unless the next one is already being typed", async () => {
    const { onCreate } = setup({
      fields: { title: { type: "text", required: true } },
      onCreate: mock<NewRowConfig["onCreate"]>(async () => false),
    });
    const title = screen.getByRole("textbox") as HTMLInputElement;
    fireEvent.change(title, { target: { value: "Longshore" } });
    await create();
    expect(onCreate).toHaveBeenCalledTimes(1);
    expect(title.value).toBe("Longshore");
  });

  it("omits hidden custom fields unless seeded by a group header", async () => {
    const fields: NewRowConfig["fields"] = {
      title: { type: "text", required: true },
      cf_6: { type: "text", label: "Notes" },
      cf_4: { type: "checkbox", label: "Cleared" },
    };

    const visible = setup({ fields, columnIds: ["title", "cf_6"] });
    expect(screen.queryByRole("checkbox")).toBeNull();
    const [title, notes] = screen.getAllByRole("textbox");
    fireEvent.change(title!, { target: { value: "Night Drive" } });
    fireEvent.change(notes!, { target: { value: "comp the vocal" } });
    await create();
    expect(visible.onCreate).toHaveBeenCalledWith({
      title: "Night Drive",
      cf_6: "comp the vocal",
    });

    cleanup();
    const seeded = setup({
      fields,
      columnIds: ["title"],
      initialValues: { cf_4: true },
      lockedFields: ["cf_4"],
    });
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "Night Drive" },
    });
    await create();
    expect(seeded.onCreate).toHaveBeenCalledWith({
      title: "Night Drive",
      cf_4: true,
    });
  });
});

describe("DraftCardForm", () => {
  it("renders visible labels for every stacked field including checkbox and date, with coarse touch heights", () => {
    const levels = [
      scaleLevel(1, "Normal", 0, { isDefault: true }),
      scaleLevel(2, "High", 1),
    ];
    const onCreate = mock<NewRowConfig["onCreate"]>(async () => true);

    render(
      <DraftCardForm
        config={{
          entityLabel: "track",
          fields: {
            title: { type: "text", placeholder: "Track title", required: true },
            releaseDate: { type: "date" },
            priority: { type: "priority", priorityLevels: levels },
            explicit: { type: "checkbox", label: "Explicit" },
          },
          onCreate,
        }}
        columnIds={["title", "releaseDate", "priority", "explicit"]}
      />
    );

    const titleInput = screen.getByLabelText("Title *");
    expect(titleInput.className).toContain("coarse:min-h-11");

    const dateInput = screen.getByLabelText("Release date");
    expect((dateInput as HTMLInputElement).type).toBe("date");
    expect(dateInput.className).toContain("coarse:min-h-11");

    const priorityTrigger = screen.getByRole("combobox", { name: "Priority" });
    expect(priorityTrigger.className).toContain("coarse:min-h-11");

    const checkbox = screen.getByLabelText("Explicit");
    expect((checkbox as HTMLInputElement).type).toBe("checkbox");
    expect(checkbox.parentElement?.className).toContain("coarse:min-h-11");
  });
});
