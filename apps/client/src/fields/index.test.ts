import { FIELD_KINDS, describeValue, fieldKind } from "@/fields";
import { HIGH, NONE } from "@/fields/priority-fixture";
import type { FieldConfig } from "@/fields/types";
import { defaultFormatters } from "@workspace/ui/lib/formatters";
import { describe, expect, it } from "bun:test";

const none: FieldConfig = {};
const required: FieldConfig = { required: true };

describe("field parsing and formatting", () => {
  it("describeValue formats dates/numbers/checkboxes for display while keeping raw editor formatting", () => {
    const formatters = defaultFormatters();
    expect(describeValue({ type: "date" }, "2026-08-03", formatters)).toBe(
      "3 Aug 2026"
    );
    expect(describeValue({ type: "number" }, 12345, formatters)).toBe("12,345");
    expect(describeValue({ type: "checkbox" }, true, formatters)).toBe("Yes");
    expect(fieldKind("date").format("2026-08-03", none)).toBe("2026-08-03");
    expect(fieldKind("number").format(12345, none)).toBe("12345");
  });

  it("text trims values, maps blank to null, and enforces required", () => {
    const { parse } = fieldKind("text");
    expect(parse("  Kick  ", none)).toEqual({ ok: true, value: "Kick" });
    expect(parse("   ", none)).toEqual({ ok: true, value: null });
    expect(parse("  ", required)).toEqual({ ok: false, error: "Required" });
  });

  it("number parses finite decimals and rejects malformed or non-finite input", () => {
    const { parse } = fieldKind("number");
    expect(parse(" 42 ", none)).toEqual({ ok: true, value: 42 });
    expect(parse("-1.5", none)).toEqual({ ok: true, value: -1.5 });
    expect(parse("", none)).toEqual({ ok: true, value: null });
    expect(parse("", required)).toEqual({ ok: false, error: "Required" });
    for (const raw of ["1,5", "12abc", "Infinity", "-Infinity", "NaN"]) {
      expect(parse(raw, none)).toEqual({
        ok: false,
        error: "Must be a number",
      });
    }
  });

  it("date validates real calendar dates including leap years and rejects rollover/wrong formats", () => {
    const { parse } = fieldKind("date");
    expect(parse(" 2028-02-29 ", none)).toEqual({
      ok: true,
      value: "2028-02-29",
    });
    expect(parse("2000-02-29", none)).toEqual({
      ok: true,
      value: "2000-02-29",
    });
    expect(parse(" ", required)).toEqual({ ok: false, error: "Required" });
    for (const bad of [
      "2026-02-29",
      "1900-02-29",
      "2026-04-31",
      "2026-13-01",
      "2026-3-4",
      "2026/03/04",
      "2026-03-04T10:00:00Z",
    ]) {
      expect(parse(bad, none)).toEqual({
        ok: false,
        error: "Must be a date (YYYY-MM-DD)",
      });
    }
  });

  it("url allows only http/https links and blocks javascript:/data:/schemeless values", () => {
    const { parse } = fieldKind("url");
    expect(parse("  https://stems.example.com/a  ", none)).toEqual({
      ok: true,
      value: "https://stems.example.com/a",
    });
    expect(parse("", none)).toEqual({ ok: true, value: null });
    for (const unsafe of [
      "stems.example.com/a",
      "javascript:alert(1)",
      "data:text/html,x",
      "ftp://a.b",
    ]) {
      expect(parse(unsafe, none)).toEqual({
        ok: false,
        error: "Must be a full link (https://…)",
      });
    }
  });

  it("select matches labels case-insensitively or by option value and formats removed ids safely", () => {
    const { parse, format } = fieldKind("select");
    const options: FieldConfig = {
      options: [
        { value: "o1", label: "Idea" },
        { value: "o2", label: "Final Mix" },
      ],
    };
    expect(parse("  FINAL MIX ", options)).toEqual({ ok: true, value: "o2" });
    expect(parse("o1", options)).toEqual({ ok: true, value: "o1" });
    expect(parse("Final", options)).toEqual({
      ok: false,
      error: "Not one of the options",
    });
    expect(format("o2", options)).toBe("Final Mix");
    expect(format("removed-id", options)).toBe("removed-id");
  });

  it("checkbox parses booleans/blank (even when required) and rejects non-boolean strings", () => {
    const { parse } = fieldKind("checkbox");
    expect(parse(" TRUE ", none)).toEqual({ ok: true, value: true });
    expect(parse("", required)).toEqual({ ok: true, value: false });
    for (const bad of ["yes", "1", "on", "truee"]) {
      expect(parse(bad, none)).toEqual({
        ok: false,
        error: "Must be true or false",
      });
    }
  });

  it("status validates known status ids and builds optimistic patches", () => {
    const { parse, format, optimisticPatch } = FIELD_KINDS.status;
    const done = { id: 7, name: "Done" } as NonNullable<
      FieldConfig["statuses"]
    >[number];
    const config: FieldConfig = { statuses: [done] };

    expect(parse(" 7 ", config)).toEqual({ ok: true, value: 7 });
    expect(parse("Done", config)).toEqual({ ok: false, error: "Not a status" });
    expect(parse("9", config)).toEqual({ ok: false, error: "Not a status" });
    expect(format(7, config)).toBe("Done");
    expect(format(9, config)).toBe("");
    expect(optimisticPatch("7", config)).toEqual({ statusId: 7, status: done });
    expect(optimisticPatch(null, config)).toEqual({
      statusId: null,
      status: null,
    });
  });

  it("priority resolves project scale levels and maps blank to the default level", () => {
    const { parse, format } = fieldKind("priority");
    const scale: FieldConfig = { priorityLevels: [NONE, HIGH] };
    expect(parse(" High ", scale)).toEqual({ ok: true, value: HIGH.id });
    expect(parse("", { ...scale, required: true })).toEqual({
      ok: true,
      value: NONE.id,
    });
    expect(parse("critical", scale)).toEqual({
      ok: false,
      error: "Not a priority",
    });
    expect(format(HIGH.id, scale)).toBe("High");
  });

  it("list splits/trims comma-separated entries, drops empties, enforces required, and round-trips", () => {
    const { parse, format } = fieldKind("list");
    expect(parse("Ada, Bea ,,Cy ", none)).toEqual({
      ok: true,
      value: ["Ada", "Bea", "Cy"],
    });
    expect(parse(" , ", required)).toEqual({ ok: false, error: "Required" });
    const entries = ["Ada", "Bea", "Ada"];
    expect(parse(format(entries, none), none)).toEqual({
      ok: true,
      value: entries,
    });
  });
});
