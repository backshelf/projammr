import { customField as field } from "@/fields/custom-field-fixture";
import { describe, expect, it } from "bun:test";

import {
  customFieldGroupings,
  customFieldGroupKey,
  customFieldSeed,
} from "./custom-field-parts";

const FIELDS = [
  field(1, "Mood", "select", [
    { id: "a1", label: "Dark" },
    { id: "b2", label: "Mellow" },
  ]),
  field(2, "Energy", "number"),
  field(4, "Cleared", "checkbox"),
  field(5, "Stems", "url"),
];

describe("custom field grouping and draft seeding", () => {
  it("offers groupings only for select and checkbox fields and keys rows to match server groups", () => {
    expect(customFieldGroupings(FIELDS)).toEqual([
      { id: "cf_1", label: "Mood", filterParam: "cf_1" },
      { id: "cf_4", label: "Cleared", filterParam: "cf_4" },
    ]);

    const row = { fields: { cf_1: "b2", cf_4: false } };
    expect(customFieldGroupKey(row, "cf_1")).toBe("b2");
    expect(customFieldGroupKey(row, "cf_4")).toBe("false");
    expect(customFieldGroupKey({ fields: {} }, "cf_1")).toBeNull();
  });

  it("seeds a draft with a select option id or checkbox boolean, and ignores non-groupable fields", () => {
    expect(customFieldSeed(FIELDS, "cf_1", "b2")).toEqual({
      field: "cf_1",
      value: "b2",
    });
    expect(customFieldSeed(FIELDS, "cf_4", "true")).toEqual({
      field: "cf_4",
      value: true,
    });
    expect(customFieldSeed(FIELDS, "cf_4", "false")).toEqual({
      field: "cf_4",
      value: false,
    });
    expect(customFieldSeed(FIELDS, "status", "3")).toBeNull();
    expect(customFieldSeed(FIELDS, "cf_2", "7")).toBeNull();
    expect(customFieldSeed(FIELDS, "cf_99", "x")).toBeNull();
  });
});
