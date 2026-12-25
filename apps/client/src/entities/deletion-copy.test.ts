import { describe, expect, it } from "bun:test";

import { DELETE_CONFIRM } from "./deletion-copy";

describe("DELETE_CONFIRM", () => {
  it("offers a plain move to the trash for tracks and collections, saying how long it lasts", () => {
    for (const kind of ["track", "collection"] as const) {
      for (const count of [1, 2]) {
        const confirm = DELETE_CONFIRM[kind](count);
        expect(confirm).toMatchObject({
          confirmLabel: "Move to trash",
          destructive: false,
        });
        expect(confirm.description).toContain("restored for 30 days");
        expect(confirm.description).not.toContain("cannot be undone");
      }
    }
    expect(DELETE_CONFIRM.collection(2).description).toContain(
      "Their tracks stay in the project."
    );
  });

  it("keeps the full warning for a session, which has no trash", () => {
    const confirm = DELETE_CONFIRM.session(1);
    expect(confirm.description).toContain("This cannot be undone.");
    expect(confirm.destructive).toBeUndefined();
  });
});
