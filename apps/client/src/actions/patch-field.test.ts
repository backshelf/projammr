import { beforeEach, describe, expect, it, mock } from "bun:test";

mock.module("server-only", () => ({}));

const refresh = mock();
mock.module("next/cache", () => ({ refresh }));

const PATCH = mock();
mock.module("@/lib/server-api", () => ({
  serverApi: {
    GET: mock(),
    POST: mock(),
    PATCH,
    PUT: mock(),
    DELETE: mock(),
  },
}));

const { patchEntity } = await import("@/lib/patch-entity");
const { patchField } = await import("./patch-field");
const { saveRichText } = await import("./save-description");

beforeEach(() => {
  refresh.mockReset();
  PATCH.mockReset();
});

describe("patchEntity and patchField runtime guards", () => {
  it("returns an ActionError instead of throwing on prototype keys or unknown entity types", async () => {
    for (const badType of ["constructor", "__proto__", "toString", "unknown"]) {
      const entityRes = await patchEntity(badType as never, 1, { title: "x" });
      expect(entityRes).toEqual({ error: "Invalid entity type", status: 400 });

      const fieldRes = await patchField(badType as never, 1, "title", "x");
      expect(fieldRes).toEqual({ error: "Invalid entity type", status: 400 });
    }
    expect(PATCH).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("rejects non-positive or non-integer entity ids and empty field names", async () => {
    expect(await patchEntity("track", NaN, { title: "x" })).toEqual({
      error: "Invalid entity id",
      status: 400,
    });
    expect(await patchEntity("track", 0, { title: "x" })).toEqual({
      error: "Invalid entity id",
      status: 400,
    });
    expect(await patchField("track", 1, "", "x")).toEqual({
      error: "Invalid field name",
      status: 400,
    });
    expect(PATCH).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("patches a valid entity field and refreshes the route", async () => {
    PATCH.mockResolvedValue({
      data: { id: 7, title: "Night Drive" },
      response: new Response(null, { status: 200 }),
    });

    const res = await patchField("track", 7, "title", "Night Drive");
    expect(res).toEqual({ id: 7, title: "Night Drive" });
    expect(PATCH).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});

describe("saveRichText runtime guards", () => {
  it("returns an ActionError on malformed JSON or non-string content without calling the API", async () => {
    expect(await saveRichText("track", 7, "notes", "{not json")).toEqual({
      error: "Invalid rich-text content",
      status: 400,
    });
    expect(await saveRichText("track", 7, "notes", 123 as never)).toEqual({
      error: "Invalid rich-text content",
      status: 400,
    });
    expect(
      await saveRichText("constructor" as never, 7, "notes", "[]")
    ).toEqual({
      error: "Invalid entity type",
      status: 400,
    });
    expect(PATCH).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("parses valid JSON and patches without refreshing", async () => {
    PATCH.mockResolvedValue({
      data: { id: 7 },
      response: new Response(null, { status: 200 }),
    });

    const res = await saveRichText(
      "track",
      7,
      "notes",
      JSON.stringify([{ type: "paragraph" }])
    );
    expect(res).toEqual({ id: 7 });
    expect(PATCH).toHaveBeenCalledWith("/api/tracks/{id}", {
      params: { path: { id: "7" } },
      body: { notes: [{ type: "paragraph" }] },
    });
    expect(refresh).not.toHaveBeenCalled();
  });
});
