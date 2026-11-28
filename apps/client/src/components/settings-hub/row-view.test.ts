import { describe, expect, it } from "bun:test";
import { defineSetting } from "@workspace/settings";
import { z } from "zod";
import { rowView } from "./row-view";
import type { HubRow } from "./types";

/** A member default an editor may write at a project: the key's `minRole` sits below the role that locks. */
const editorKey = defineSetting({
  key: "fixture.editorWritable",
  group: "fixture",
  label: "Editor writable",
  description: "A setting declared by a test.",
  keywords: [],
  audience: "all",
  scopes: ["user", "project", "instance"],
  schema: z.string(),
  default: "d",
  control: { kind: "text" },
});

const EDITOR: Pick<HubRow, "writable" | "lockable"> = {
  writable: { user: true, project: true, instance: false },
  lockable: { user: false, project: false, instance: false },
};

const ADMIN: Pick<HubRow, "writable" | "lockable"> = {
  writable: { user: true, project: true, instance: false },
  lockable: { user: false, project: true, instance: false },
};

const row = (fields: Partial<HubRow>): HubRow => ({
  effective: "p",
  source: "project",
  values: { project: "p" },
  ...EDITOR,
  ...fields,
});

describe("rowView permissions", () => {
  it("offers a lock only when the server marks the scope lockable", () => {
    expect(rowView(editorKey, "project", row(ADMIN)).lock).toEqual({
      locked: false,
    });

    const editorView = rowView(editorKey, "project", row(EDITOR));
    expect(editorView.editable).toBe(true);
    expect(editorView.lock).toBeUndefined();

    expect(
      rowView(
        editorKey,
        "project",
        row({ ...ADMIN, lockable: { user: false } })
      ).lock
    ).toBeUndefined();
  });

  it("gates Reset on a scope-locked row by whether the caller can lock at that scope", () => {
    expect(rowView(editorKey, "project", row(EDITOR)).resettable).toBe(true);

    const lockedForEditor = rowView(
      editorKey,
      "project",
      row({ ...EDITOR, lockedBy: "project" })
    );
    expect(lockedForEditor.modified).toBe(true);
    expect(lockedForEditor.resettable).toBe(false);

    const lockedForAdmin = rowView(
      editorKey,
      "project",
      row({ ...ADMIN, lockedBy: "project" })
    );
    expect(lockedForAdmin.resettable).toBe(true);
    expect(lockedForAdmin.lock).toEqual({ locked: true });
  });

  it("offers no Reset on an inherited or non-writable row", () => {
    expect(
      rowView(editorKey, "project", row({ ...EDITOR, values: {} })).resettable
    ).toBe(false);
    expect(
      rowView(
        editorKey,
        "project",
        row({ writable: { project: false }, lockable: { project: true } })
      ).resettable
    ).toBe(false);
  });

  it("still offers a member Reset under an instance lock, which is the instance's to lift and not theirs", () => {
    const view = rowView(
      editorKey,
      "user",
      row({
        source: "instance",
        effective: "i",
        lockedBy: "instance",
        values: { user: "u", instance: "i" },
        writable: { user: true, instance: false },
        lockable: { user: false, instance: false },
      })
    );

    expect(view.resettable).toBe(true);
  });
});
