import { describe, expect, it } from "bun:test";
import { isNotFound, toActionOutcome, toActionResult } from "./action-result";

const failure = (
  status: number,
  body?: BodyInit,
  contentType = "application/json"
) =>
  new Response(body, {
    status,
    headers: body === undefined ? undefined : { "content-type": contentType },
  });

describe("toActionResult", () => {
  it("extracts error message, status, code, and details from API envelope or pre-parsed error", async () => {
    const details = { scopeKind: "project", usedBytes: 1, limitBytes: 2 };
    const result = await toActionResult(
      {
        response: failure(
          413,
          JSON.stringify({
            error: "This project is at its storage limit",
            code: "storage_limit",
            details,
          })
        ),
      },
      "Failed to upload asset"
    );

    expect(result).toEqual({
      error: "This project is at its storage limit",
      status: 413,
      code: "storage_limit",
      details,
    });

    const consumed = failure(
      422,
      JSON.stringify({ error: "Name is required" })
    );
    await consumed.text();
    expect(
      await toActionResult(
        {
          response: consumed,
          error: { error: "Name is required", code: "invalid" },
        },
        "Failed to create track"
      )
    ).toEqual({ error: "Name is required", status: 422, code: "invalid" });
  });

  it("falls back to status table for non-JSON bodies and caller fallback for undocumented statuses", async () => {
    expect(
      await toActionResult(
        { response: failure(404, "Not Found", "text/plain") },
        "Failed to load track"
      )
    ).toEqual({ error: "Not found", status: 404 });

    expect(
      await toActionResult({ response: failure(500) }, "Failed to load track")
    ).toEqual({ error: "Failed to load track", status: 500 });
  });

  it("prefers explicit per-status message override while preserving status and code", async () => {
    const result = await toActionResult(
      {
        response: failure(
          413,
          JSON.stringify({
            error: "This project is at its storage limit",
            code: "storage_limit",
          })
        ),
      },
      "Failed to upload asset",
      { messages: { 413: "Too big" } }
    );

    expect(result).toEqual({
      error: "Too big",
      status: 413,
      code: "storage_limit",
    });
  });

  it("returns data on success, allows empty only when requested, and fails unexpected empty 2xx", async () => {
    expect(
      await toActionResult<{ id: number }>(
        { response: new Response(null, { status: 200 }), data: { id: 7 } },
        "Failed to load track"
      )
    ).toEqual({ id: 7 });

    expect(
      await toActionResult(
        { response: new Response(null, { status: 204 }) },
        "Failed to delete track",
        { allowEmpty: true }
      )
    ).toBeUndefined();

    expect(
      await toActionResult({ response: failure(204) }, "Failed to load track")
    ).toEqual({ error: "Failed to load track", status: 204 });
  });
});

describe("toActionOutcome", () => {
  it("returns the outcome on success and surfaces status and code on failure", async () => {
    expect(
      await toActionOutcome(
        { response: new Response(null, { status: 204 }) },
        "Failed to delete track",
        "deleted"
      )
    ).toBe("deleted");

    expect(
      await toActionOutcome(
        {
          response: failure(
            413,
            JSON.stringify({
              error: "This project is at its storage limit",
              code: "storage_limit",
            })
          ),
        },
        "Failed to upload asset",
        "uploaded"
      )
    ).toEqual({
      error: "This project is at its storage limit",
      status: 413,
      code: "storage_limit",
    });
  });
});

describe("isNotFound", () => {
  it("is true for 404 and 403 only", () => {
    expect(isNotFound({ error: "Not found", status: 404 })).toBe(true);
    expect(isNotFound({ error: "Forbidden", status: 403 })).toBe(true);
    expect(isNotFound({ error: "Server error", status: 500 })).toBe(false);
    expect(isNotFound({ error: "Network error" })).toBe(false);
  });
});
