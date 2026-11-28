import { HIGH, NONE, SEEDED_SCALE } from "@/fields/priority-fixture";
import { selectOptions } from "@/fields/select-fixture";
import type { FieldConfig } from "@/fields/types";
import { describe, expect, it } from "bun:test";

import {
  draftFieldsFrom,
  type NewRowFieldConfig,
  validateDraft,
} from "./new-row";

type StatusList = NonNullable<FieldConfig["statuses"]>;
const mixing = { id: 2, name: "Mixing" } as StatusList[number];
const done = { id: 4, name: "Done" } as StatusList[number];
const statuses: StatusList = [mixing, done];

describe("validateDraft", () => {
  const fields: Record<string, NewRowFieldConfig> = {
    title: { type: "text", required: true },
    bpm: { type: "number" },
    statusId: { type: "status", statuses },
    releaseDate: { type: "date" },
    daw: { type: "select", options: selectOptions("Ableton", "Logic") },
  };

  it("parses filled fields with their kinds and reads blank optional fields as null", () => {
    expect(
      validateDraft(fields, {
        title: "  Song  ",
        bpm: "120",
        statusId: "2",
        releaseDate: "2026-01-01",
        daw: "ableton",
      })
    ).toEqual({
      ok: true,
      value: {
        title: "Song",
        bpm: 120,
        statusId: 2,
        releaseDate: "2026-01-01",
        daw: "Ableton",
      },
    });

    expect(validateDraft(fields, { title: "Song", bpm: "  " })).toEqual({
      ok: true,
      value: {
        title: "Song",
        bpm: null,
        statusId: null,
        releaseDate: null,
        daw: null,
      },
    });
  });

  it("applies initialValues for untouched/required fields, letting drafts override unlocked seeds but never locked seeds", () => {
    expect(validateDraft(fields, {}, { title: "Seeded", statusId: 4 })).toEqual(
      {
        ok: true,
        value: {
          title: "Seeded",
          bpm: null,
          statusId: 4,
          releaseDate: null,
          daw: null,
        },
      }
    );

    const unlocked = validateDraft(
      fields,
      { title: "Song", statusId: "2" },
      { statusId: 4 }
    );
    expect(unlocked.ok && unlocked.value.statusId).toBe(2);

    const locked = validateDraft(
      fields,
      { title: "Song", statusId: "2" },
      { statusId: 4 },
      ["statusId"]
    );
    expect(locked.ok && locked.value.statusId).toBe(4);
  });

  it("reports empty required fields and parse failures in declaration order, preferring parse errors over Required", () => {
    const result = validateDraft(
      {
        name: { type: "text", required: true },
        bpm: { type: "number", required: true },
        releaseDate: { type: "date" },
        daw: { type: "select", options: selectOptions("Ableton") },
        statusId: { type: "status", statuses },
      },
      {
        name: "  ",
        bpm: "fast",
        releaseDate: "2026-02-30",
        daw: "Reaper",
        statusId: "9",
      }
    );
    expect(result).toEqual({
      ok: false,
      errors: [
        { field: "name", error: "Required" },
        { field: "bpm", error: "Must be a number" },
        { field: "releaseDate", error: "Must be a date (YYYY-MM-DD)" },
        { field: "daw", error: "Not one of the options" },
        { field: "statusId", error: "Not a status" },
      ],
    });
  });

  it("defaults untouched checkboxes to false and priorities to the scale default, rejecting invalid text", () => {
    const cfg: Record<string, NewRowFieldConfig> = {
      mastered: { type: "checkbox" },
      priority: { type: "priority", priorityLevels: SEEDED_SCALE },
    };
    expect(validateDraft(cfg, {})).toEqual({
      ok: true,
      value: { mastered: false, priority: NONE.id },
    });
    expect(validateDraft(cfg, { mastered: "true", priority: "High" })).toEqual({
      ok: true,
      value: { mastered: true, priority: HIGH.id },
    });
    expect(validateDraft(cfg, {}, { priority: HIGH.id }, ["priority"])).toEqual(
      {
        ok: true,
        value: { mastered: false, priority: HIGH.id },
      }
    );
    expect(validateDraft(cfg, { mastered: "yes", priority: "asap" })).toEqual({
      ok: false,
      errors: [
        { field: "mastered", error: "Must be true or false" },
        { field: "priority", error: "Not a priority" },
      ],
    });
  });

  it("splits list fields into arrays, rejects blank required lists, and accepts freeform suggest values", () => {
    expect(
      validateDraft(
        {
          artists: { type: "list" },
          dawName: { type: "suggest", suggestions: ["Ableton Live"] },
        },
        { artists: " A,B , ,C ", dawName: "Bitwig" }
      )
    ).toEqual({
      ok: true,
      value: { artists: ["A", "B", "C"], dawName: "Bitwig" },
    });
    expect(validateDraft({ artists: { type: "list" } }, {})).toEqual({
      ok: true,
      value: { artists: [] },
    });
    expect(
      validateDraft({ artists: { type: "list", required: true } }, {})
    ).toEqual({
      ok: false,
      errors: [{ field: "artists", error: "Required" }],
    });
  });
});

describe("draftFieldsFrom", () => {
  it("picks editable configs in listed order, skips missing ids, and merges extras at their listed position", () => {
    const editable = {
      artists: { type: "text", placeholder: "Names" },
      priority: { type: "priority", priorityLevels: SEEDED_SCALE },
    } satisfies Record<string, NewRowFieldConfig>;

    const fields = draftFieldsFrom(
      editable,
      ["title", "artists", "missing", "priority"],
      {
        title: { type: "text", placeholder: "Track title", required: true },
        collection: { type: "number" },
      }
    );

    expect(Object.keys(fields)).toEqual([
      "title",
      "artists",
      "priority",
      "collection",
    ]);
    expect(fields.title?.required).toBe(true);
    expect(
      validateDraft({ priority: fields.priority! }, { priority: "High" })
    ).toEqual({
      ok: true,
      value: { priority: HIGH.id },
    });
  });
});
