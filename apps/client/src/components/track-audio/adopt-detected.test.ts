import { describe, expect, it } from "bun:test";
import { adoptKeyPatches, adoptTempoPatch } from "./adopt-detected";

describe("adopt-detected", () => {
  it("splits a detected key into rootNote/scale session patches and rejects missing modes", () => {
    expect(adoptKeyPatches(42, "F♯ minor")).toEqual([
      {
        entityType: "session",
        entityId: 42,
        fieldName: "rootNote",
        value: "F♯",
      },
      {
        entityType: "session",
        entityId: 42,
        fieldName: "scale",
        value: "minor",
      },
    ]);
    expect(adoptKeyPatches(42, "F♯")).toBeNull();
  });

  it("writes the detected tempo as a string matching the session field", () => {
    expect(adoptTempoPatch(42, 128.4)).toEqual({
      entityType: "session",
      entityId: 42,
      fieldName: "tempo",
      value: "128.4",
    });
  });
});
