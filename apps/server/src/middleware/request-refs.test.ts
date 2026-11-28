import { describe, expect, it } from "bun:test";
import { Hono } from "hono";
import { jsonErrorHandler } from "../lib/http.js";
import { numberOf, positiveInt, requireProjectInBody } from "./request-refs.js";

describe("request-refs", () => {
  it("positiveInt and numberOf accept positive safe integers and reject non-positive, fractional, non-finite, unsafe, and boolean values", () => {
    expect(positiveInt("1")).toBe(1);
    expect(positiveInt(String(Number.MAX_SAFE_INTEGER))).toBe(
      Number.MAX_SAFE_INTEGER
    );
    expect(numberOf(42)).toBe(42);
    expect(numberOf(" 7 ")).toBe(7);

    for (const bad of [
      undefined,
      "",
      "   ",
      "0",
      "-1",
      "1.5",
      "Infinity",
      "NaN",
      "1e2",
      " 42 ",
      "abc",
      "9007199254740993",
    ]) {
      expect(positiveInt(bad)).toBeNull();
    }

    for (const bad of [
      null,
      undefined,
      "",
      0,
      -1,
      1.5,
      Infinity,
      NaN,
      Number.MAX_SAFE_INTEGER + 1,
      true,
      false,
      [],
      {},
    ]) {
      expect(numberOf(bad)).toBeNull();
    }
  });

  it("requireProjectInBody resolves positive projectId and 400s invalid values", async () => {
    const app = new Hono();
    app.post("/items", async (c) => c.json(await requireProjectInBody(c)));
    app.onError(jsonErrorHandler);

    const ok = await app.request("/items", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId: 7 }),
    });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ kind: "project", id: 7 });

    for (const projectId of ["", 0, -1, 1.5, "1.5", "Infinity", null, true]) {
      const res = await app.request("/items", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId }),
      });
      expect(res.status, String(projectId)).toBe(400);
    }
  });
});
