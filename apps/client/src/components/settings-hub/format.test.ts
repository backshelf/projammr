import { describe, expect, it } from "bun:test";
import {
  defineSetting,
  SETTINGS,
  type SettingControl,
  type SettingDefinition,
} from "@workspace/settings";
import { z } from "zod";
import {
  formatSettingValue,
  NOT_SET,
  sameSettingValue,
  summariseSettingValue,
} from "./format";

/** A setting with `control`, its schema accepting anything, for the formatter alone. */
const withControl = (control: SettingControl): SettingDefinition =>
  defineSetting({
    key: "fixture.value",
    group: "fixture",
    label: "Value",
    description: "A setting declared by a test.",
    keywords: [],
    scopes: ["user"],
    schema: z.unknown(),
    default: null,
    control,
    audience: "all",
  });

const OPTIONS = [
  { value: "open", label: "Open" },
  { value: "closed", label: "Invite only" },
] as const;

describe("formatSettingValue", () => {
  it("formats values according to their control kind", () => {
    expect(formatSettingValue(withControl({ kind: "toggle" }), true)).toBe(
      "On"
    );
    expect(
      formatSettingValue(
        withControl({ kind: "select", options: OPTIONS }),
        "closed"
      )
    ).toBe("Invite only");
    expect(
      formatSettingValue(
        withControl({ kind: "multiselect", options: OPTIONS }),
        ["open", "closed"]
      )
    ).toBe("Open, Invite only");
    expect(
      formatSettingValue(withControl({ kind: "list", item: "path" }), [])
    ).toBe("(none)");
    expect(
      formatSettingValue(withControl({ kind: "number", unit: "LUFS" }), -14)
    ).toBe("-14 LUFS");
    expect(
      formatSettingValue(withControl({ kind: "duration", unit: "min" }), 1)
    ).toBe("1 minute");
    expect(
      formatSettingValue(withControl({ kind: "duration", unit: "d" }), 30)
    ).toBe("30 days");
    expect(
      formatSettingValue(withControl({ kind: "text" }), "  two\n lines ")
    ).toBe("“two lines”");
    expect(
      formatSettingValue(SETTINGS["instance-access.registration"], "closed")
    ).toBe("Invite only");
  });

  it("handles null, mismatched value shapes, and unknown settings without throwing", () => {
    expect(formatSettingValue(withControl({ kind: "toggle" }), null)).toBe(
      NOT_SET
    );
    expect(formatSettingValue(undefined, undefined)).toBe(NOT_SET);
    expect(
      formatSettingValue(
        withControl({ kind: "select", options: OPTIONS }),
        "gone"
      )
    ).toBe("gone");
    expect(formatSettingValue(withControl({ kind: "toggle" }), "yes")).toBe(
      "yes"
    );
    expect(formatSettingValue(withControl({ kind: "number" }), [1, 2])).toBe(
      "[1,2]"
    );
    expect(formatSettingValue(undefined, "loud")).toBe("loud");
  });
});

describe("summariseSettingValue", () => {
  it("keeps short values whole, counts long lists, and truncates long strings with full title", () => {
    expect(
      summariseSettingValue(withControl({ kind: "text" }), "short")
    ).toEqual({ text: "“short”" });

    const paths = ["/Volumes/Music/Projects", "/Users/me/Ableton/User Library"];
    expect(
      summariseSettingValue(withControl({ kind: "list", item: "path" }), paths)
    ).toEqual({ text: "2 items", whole: paths.join(", ") });

    const text = "x".repeat(60);
    const summary = summariseSettingValue(
      withControl({ kind: "custom", component: "Any" }),
      text
    );
    expect(summary.text).toBe(`${"x".repeat(40)}…`);
    expect(summary.whole).toBe(text);
  });
});

describe("sameSettingValue", () => {
  it("compares scalars, arrays, and nested records structurally", () => {
    expect(sameSettingValue("a", "a")).toBe(true);
    expect(sameSettingValue({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] })).toBe(
      true
    );
    expect(sameSettingValue(null, null)).toBe(true);

    expect(sameSettingValue("a", "b")).toBe(false);
    expect(sameSettingValue(["a", "b"], ["a, b"])).toBe(false);
    expect(sameSettingValue(["a"], { 0: "a" })).toBe(false);
    expect(sameSettingValue({ a: 1 }, { a: 1, b: 2 })).toBe(false);
    expect(sameSettingValue(null, "a")).toBe(false);
  });
});
