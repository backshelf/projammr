import { describe, expect, it } from "bun:test";

import { DELETION_LOSS } from "./deletion-copy";

describe("DELETION_LOSS", () => {
  it("counts what a track page knows is lost, and leaves out what there is none of", () => {
    const loss = DELETION_LOSS.track(1, { versions: 3, attachments: 0 });
    expect(loss).toContain("its 3 audio versions, comments");
    expect(loss).not.toContain("attachment");
    expect(loss).toContain("archive it instead");
  });

  it("says a collection's tracks survive it", () => {
    expect(DELETION_LOSS.collection(1)).toContain(
      "Its tracks stay in the project."
    );
    expect(DELETION_LOSS.collection(2)).toContain(
      "Their tracks stay in the project."
    );
  });
});
