import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { customField } from "@/fields/custom-field-fixture";
import { HIGH, LOW, URGENT } from "@/fields/priority-fixture";
import type { CustomField } from "@workspace/api/api";
import { MotionProvider } from "@workspace/ui/components/motion-provider";
import { afterEach, describe, expect, it, mock } from "bun:test";

import { FilterSheet } from "./cards/FilterSheet";
import { customFieldFilterColumns } from "./custom-field-parts";
import {
  FilterMenu,
  filterPatch,
  filterSummary,
  filterValue,
  rangeEnds,
  rangeValue,
  toggleMember,
} from "./filter-controls";
import { priorityFilterColumn } from "./Priority";
import { unfinishedShortcuts } from "./status-filter";
import type {
  ChoiceFilterConfig,
  FilterColumnConfig,
  RangeFilterConfig,
  TextFilterConfig,
} from "./generic-table-types";

afterEach(cleanup);

const energy: RangeFilterConfig = {
  id: "cf_2",
  label: "Energy",
  param: "cf_2",
  control: "range",
  input: "number",
};
const notes: TextFilterConfig = {
  id: "cf_6",
  label: "Notes",
  param: "cf_6",
  control: "text",
};
const mood: ChoiceFilterConfig = {
  id: "cf_1",
  label: "Mood",
  param: "cf_1",
  options: [
    { value: "a1", label: "Dark" },
    { value: "b2", label: "Mellow" },
  ],
  multiple: true,
};

function renderMenu(
  config: FilterColumnConfig,
  value: string | null = null,
  counts?: Record<string, number>
) {
  const onChange = mock();
  render(
    <FilterMenu
      config={config}
      value={value}
      counts={counts}
      onChange={onChange}
    />,
    { wrapper: MotionProvider }
  );
  return { onChange };
}

describe("a retired option", () => {
  const collections: ChoiceFilterConfig = {
    id: "collections",
    label: "Collection",
    param: "collection",
    options: [
      { value: "1", label: "Night EP" },
      { value: "2", label: "Old LP (archived)", retired: true },
    ],
  };

  it("is offered only while the filter holds it", async () => {
    renderMenu(collections);
    await open(/Collection/);
    expect(screen.queryByText("Night EP")).not.toBeNull();
    expect(screen.queryByText("Old LP (archived)")).toBeNull();
    cleanup();

    renderMenu(collections, "2");
    await open(/Collection: Old LP \(archived\)/);
    expect(
      screen
        .getAllByRole("menuitemcheckbox")
        .map((option) => option.getAttribute("aria-checked"))
    ).toEqual(["false", "true"]);
  });
});

async function open(name: RegExp) {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });
}

describe("filter encodings", () => {
  it("encodes, decodes, and summarises closed and open-ended ranges", () => {
    expect(rangeEnds("3..9")).toEqual({ from: "3", to: "9" });
    expect(rangeEnds("..9")).toEqual({ from: "", to: "9" });
    expect(rangeEnds("3..")).toEqual({ from: "3", to: "" });
    expect(rangeEnds(null)).toEqual({ from: "", to: "" });
    expect(rangeValue(" 3 ", "")).toBe("3..");
    expect(rangeValue("", "")).toBeNull();
    expect(filterSummary(energy, "3..9")).toBe("3–9");
    expect(filterSummary(energy, "3..")).toBe("≥ 3");
    expect(filterSummary(energy, "..9")).toBe("≤ 9");
  });

  it("toggles membership sets and keeps commas intact in single-choice values", () => {
    expect(toggleMember(null, "a1")).toBe("a1");
    expect(toggleMember("a1", "b2")).toBe("a1,b2");
    expect(toggleMember("a1,b2", "a1")).toBe("b2");
    expect(toggleMember("a1", "a1")).toBeNull();
    expect(filterSummary(mood, "a1,b2")).toBe("Dark +1");
    expect(filterSummary(mood, "gone")).toBe("gone");

    const artist: ChoiceFilterConfig = {
      id: "artists",
      label: "Artist",
      param: "artist",
      options: [{ value: "Ada, Bob", label: "Ada, Bob" }],
    };
    expect(filterSummary(artist, "Ada, Bob")).toBe("Ada, Bob");
  });
});

describe("FilterMenu controls", () => {
  it("applies closed or open ranges, hydrates existing bounds, and clears", async () => {
    const { onChange } = renderMenu(energy);
    await open(/Energy/);
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "5" } });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "9" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    });
    expect(onChange).toHaveBeenCalledWith("5..9");
    cleanup();

    const clear = renderMenu(energy, "3..9");
    expect(screen.getByRole("button", { name: /Energy: 3–9/ })).toBeTruthy();
    await open(/Energy/);
    expect((screen.getByLabelText("From") as HTMLInputElement).value).toBe("3");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    });
    expect(clear.onChange).toHaveBeenCalledWith(null);
  });

  it("rejects unparseable range ends and inverted From > To bounds", async () => {
    const { onChange } = renderMenu(energy);
    await open(/Energy/);
    fireEvent.change(screen.getByLabelText("From"), {
      target: { value: "loud" },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    });
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toBe(
      "From: Must be a number"
    );

    fireEvent.change(screen.getByLabelText("From"), { target: { value: "9" } });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "5" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    });
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toBe("From is after To");
  });

  it("applies trimmed text filter values", async () => {
    const { onChange } = renderMenu(notes);
    await open(/Notes/);
    fireEvent.change(screen.getByLabelText("Contains"), {
      target: { value: " vocal " },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    });
    expect(onChange).toHaveBeenCalledWith("vocal");
  });

  it("toggles priority levels in and out of a comma list and summarises in scale order", async () => {
    const priority = priorityFilterColumn([LOW, HIGH, URGENT]);
    const idOf = (level: { id: number }) => String(level.id);

    const first = renderMenu(priority, idOf(HIGH));
    await open(/Priority/);
    await act(async () => {
      fireEvent.click(screen.getByRole("menuitemcheckbox", { name: /Low/ }));
    });
    expect(first.onChange).toHaveBeenCalledWith(`${idOf(HIGH)},${idOf(LOW)}`);
    cleanup();

    const cleared = renderMenu(priority, idOf(HIGH));
    await open(/Priority/);
    await act(async () => {
      fireEvent.click(screen.getByRole("menuitemcheckbox", { name: /High/ }));
    });
    expect(cleared.onChange).toHaveBeenCalledWith(null);

    expect(filterSummary(priority, `${idOf(URGENT)},${idOf(LOW)}`)).toBe(
      `${LOW.name}, ${URGENT.name}`
    );
    expect(filterSummary(priority, `${idOf(HIGH)},999`)).toBe(
      `${HIGH.name}, 999`
    );
  });

  it("adds options in a membership filter with facet counts", async () => {
    const { onChange } = renderMenu(mood, "a1", { a1: 4, b2: 2 });
    await open(/Mood: Dark/);
    const mellow = screen.getByRole("menuitemcheckbox", { name: /Mellow/ });
    expect(mellow.textContent).toContain("2");
    await act(async () => {
      fireEvent.click(mellow);
    });
    expect(onChange).toHaveBeenCalledWith("a1,b2");
  });

  it("maps each custom field type to its server filter encoding keyed cf_<id>", () => {
    const field = (
      id: number,
      type: CustomField["type"],
      options: CustomField["options"] = []
    ) => customField(id, `F${id}`, type, options);

    const [text, number, date, select, checkbox, url] =
      customFieldFilterColumns([
        field(1, "text"),
        field(2, "number"),
        field(3, "date"),
        field(4, "select", [{ id: "x9", label: "Loud" }]),
        field(5, "checkbox"),
        field(6, "url"),
      ]);
    expect(text).toMatchObject({ param: "cf_1", control: "text" });
    expect(number).toMatchObject({ control: "range", input: "number" });
    expect(date).toMatchObject({ control: "range", input: "date" });
    expect(select).toMatchObject({
      param: "cf_4",
      multiple: true,
      options: [{ value: "x9", label: "Loud" }],
    });
    expect(checkbox).toMatchObject({
      counted: false,
      options: [
        { value: "true" },
        { value: "false" },
        { value: "unset", label: "Not set" },
      ],
    });
    expect(url).toMatchObject({
      counted: false,
      options: [{ value: "set" }, { value: "unset" }],
    });
  });

  it("opens and applies a typed range filter inside the phone FilterSheet", async () => {
    const onFiltersChange = mock();
    render(
      <FilterSheet
        open
        onOpenChange={mock()}
        filterColumns={[energy]}
        columnFilters={{ cf_2: "..9" }}
        onFiltersChange={onFiltersChange}
        sortColumns={[]}
        activeGroupKey={null}
        onGroupChange={mock()}
        onApplyView={mock()}
        viewQuery={() => ""}
      />,
      { wrapper: MotionProvider }
    );
    const row = screen.getByRole("button", { name: /Energy/ });
    expect(within(row).getByText("≤ 9")).toBeTruthy();
    await act(async () => {
      fireEvent.click(row);
    });
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    });
    expect(onFiltersChange).toHaveBeenCalledWith({ cf_2: "2..9" });
  });
});

describe("status and missing filters", () => {
  it("offers Unfinished as every status short of 100%, or not at all", () => {
    expect(
      unfinishedShortcuts([
        { id: 1, percentage: 0 },
        { id: 2, percentage: 90 },
        { id: 3, percentage: 100 },
      ])
    ).toEqual([{ value: "1,2", label: "Unfinished" }]);
    expect(unfinishedShortcuts([{ id: 3, percentage: 100 }])).toEqual([]);
  });

  it("holds a group of flags as one value, and writes each flag's own param", () => {
    const missing: FilterColumnConfig = {
      id: "missing",
      label: "Missing",
      param: "missing",
      multiple: true,
      options: [
        { value: "hasLyrics", label: "No lyrics" },
        { value: "uncollected", label: "No collection" },
      ],
      flags: { hasLyrics: "false", uncollected: "true" },
    };
    expect(filterValue(missing, { uncollected: "true", status: "1" })).toBe(
      "uncollected"
    );
    expect(filterValue(missing, {})).toBeNull();
    expect(filterPatch(missing, "hasLyrics")).toEqual({
      hasLyrics: "false",
      uncollected: null,
    });
    expect(filterPatch(missing, null)).toEqual({
      hasLyrics: null,
      uncollected: null,
    });
  });
});
