import { describe, expect, it } from "bun:test";
import { storageLimitFailure, storageLimitMessage } from "./storage-limit";

const envelope = {
  error: "This project is at its storage limit",
  code: "storage_limit",
  details: {
    scopeKind: "project",
    usedBytes: 50 * 1024 ** 3,
    limitBytes: 50 * 1024 ** 3,
  },
};

describe("storageLimitFailure", () => {
  it("extracts details from both raw JSON upload response text and parsed envelopes", () => {
    expect(storageLimitFailure({ error: JSON.stringify(envelope) })).toEqual({
      scopeKind: "project",
      usedBytes: 50 * 1024 ** 3,
      limitBytes: 50 * 1024 ** 3,
    });
    expect(storageLimitFailure(envelope)?.scopeKind).toBe("project");
  });

  it("ignores non-storage errors and malformed envelopes missing byte counts", () => {
    expect(storageLimitFailure({ error: "Network error" })).toBeNull();
    expect(
      storageLimitFailure({ error: "too big", code: "payload_too_large" })
    ).toBeNull();
    expect(
      storageLimitFailure({
        code: "storage_limit",
        details: { scopeKind: "project" },
      })
    ).toBeNull();
  });
});

describe("storageLimitMessage", () => {
  it("formats project and user cap messages", () => {
    expect(
      storageLimitMessage({
        scopeKind: "project",
        usedBytes: 50 * 1024 ** 3,
        limitBytes: 50 * 1024 ** 3,
      })
    ).toBe("This project is at its 50 GB storage limit");
    expect(
      storageLimitMessage({
        scopeKind: "user",
        usedBytes: 2 * 1024 ** 3,
        limitBytes: 5 * 1024 ** 3,
      })
    ).toBe("Your account is at its 5 GB storage limit");
  });
});
