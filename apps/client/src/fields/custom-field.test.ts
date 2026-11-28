import { fieldKind } from "@/fields";
import {
  customFieldWrites,
  fieldWriteBody,
  isCustomFieldKey,
  kindForField,
  withCustomFieldValue,
} from "@/fields/custom-field";
import { describe, expect, it } from "bun:test";

describe("custom-field helpers", () => {
  it("recognises only cf_ followed by digits", () => {
    expect(isCustomFieldKey("cf_12")).toBe(true);
    expect(isCustomFieldKey("cf_")).toBe(false);
    expect(isCustomFieldKey("cf_x")).toBe(false);
    expect(isCustomFieldKey("title")).toBe(false);
  });

  it("maps select options to id-valued field configs and preserves type validation", () => {
    const selectConfig = kindForField({
      name: "Mood",
      type: "select",
      options: [
        { id: "a1", label: "Dark", colour: "#5b4b8a" }, // eslint-disable-line no-restricted-syntax -- user data
        { id: "b2", label: "Mellow" },
      ],
    });
    expect(fieldKind(selectConfig.type).parse("mellow", selectConfig)).toEqual({
      ok: true,
      value: "b2",
    });

    const numConfig = kindForField({
      name: "Energy",
      type: "number",
      options: [],
    });
    expect(fieldKind(numConfig.type).parse("loud", numConfig)).toEqual({
      ok: false,
      error: "Must be a number",
    });
  });

  it("withCustomFieldValue deletes cleared keys while keeping false checkboxes", () => {
    expect(withCustomFieldValue({ cf_1: "a", cf_2: 3 }, "cf_2", null)).toEqual({
      cf_1: "a",
    });
    expect(withCustomFieldValue(undefined, "cf_4", false)).toEqual({
      cf_4: false,
    });
  });

  it("routes custom fields into the fields bag and collects only non-null custom draft writes", () => {
    expect(fieldWriteBody("cf_3", null)).toEqual({ fields: { cf_3: null } });
    expect(fieldWriteBody("isrc", "US1")).toEqual({ isrc: "US1" });
    expect(
      customFieldWrites({ title: "T", cf_1: "x", cf_2: null, cf_3: false })
    ).toEqual({ cf_1: "x", cf_3: false });
    expect(customFieldWrites({ title: "T", cf_1: null })).toBeUndefined();
  });
});
