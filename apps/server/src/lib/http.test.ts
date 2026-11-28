import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import {
  afterEach,
  describe as suite,
  expect,
  it,
  mock,
  spyOn,
} from "bun:test";
import { stubEnv, unstubAllEnvs } from "@workspace/test/env";
import { z } from "zod";
import {
  defaultErrorMessage,
  errorSchema,
  idParam,
  idParams,
  jsonErrorHandler,
  respond,
  validator,
} from "./http.js";

const userSchema = z.object({ id: z.number(), name: z.string() });

async function call(app: Hono, path: string, init?: RequestInit) {
  const res = await app.request(path, init);
  return { status: res.status, body: await res.json().catch(() => null) };
}

function appWithHandler() {
  const app = new Hono();
  app.onError(jsonErrorHandler);
  return app;
}

afterEach(() => {
  unstubAllEnvs();
  mock.restore();
});

suite("respond", () => {
  it("validates payloads outside production (naming route and field on drift) and skips in production", async () => {
    stubEnv("NODE_ENV", "test");

    let thrown: Error | undefined;
    const devApp = new Hono();
    devApp.onError((err, c) => {
      thrown = err;
      return c.body(null, 500);
    });
    devApp.get("/ok", (c) =>
      respond(c, userSchema, { id: 1, name: "Ada" }, 201)
    );
    devApp.get("/users/1", (c) => respond(c, userSchema, { id: 1 } as never));

    expect(await call(devApp, "/ok")).toEqual({
      status: 201,
      body: { id: 1, name: "Ada" },
    });
    expect((await devApp.request("/users/1")).status).toBe(500);
    expect(thrown?.message).toMatch(
      /^GET \/users\/1 response does not match its schema/
    );
    expect(thrown?.message).toContain("name");

    stubEnv("NODE_ENV", "production");
    const prodApp = appWithHandler();
    prodApp.get("/", (c) =>
      respond(c, userSchema, { message: "Updated" } as never)
    );
    expect(await call(prodApp, "/")).toEqual({
      status: 200,
      body: { message: "Updated" },
    });
  });
});

suite("validator", () => {
  const bodySchema = z.object({
    name: z.string().min(1),
    tags: z.array(z.object({ label: z.string() })),
    note: z.string().max(3).optional(),
  });
  const app = appWithHandler();
  app.post("/", validator("json", bodySchema), (c) =>
    c.json(c.req.valid("json"))
  );
  app.get("/search", validator("query", z.object({ q: z.string() })), (c) =>
    c.json(c.req.valid("query"))
  );

  const post = (body: unknown) =>
    call(app, "/", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

  it("passes valid bodies and formats invalid bodies/queries in the shared error envelope with too_big maximum", async () => {
    const valid = { name: "a", tags: [{ label: "x" }] };
    expect(await post(valid)).toEqual({ status: 200, body: valid });

    const invalid = await post({
      name: "",
      tags: [{ label: 1 }],
      note: "abcd",
    });
    expect(invalid.status).toBe(400);
    expect(errorSchema.parse(invalid.body)).toMatchObject({
      error: "Invalid request",
      code: "invalid_request",
    });
    expect(
      (invalid.body as { details: { issues: unknown[] } }).details.issues
    ).toEqual([
      { path: ["name"], message: expect.any(String), code: "too_small" },
      {
        path: ["tags", 0, "label"],
        message: expect.any(String),
        code: "invalid_type",
      },
      {
        path: ["note"],
        message: expect.any(String),
        code: "too_big",
        maximum: 3,
      },
    ]);

    const badQuery = await call(app, "/search");
    expect(badQuery.status).toBe(400);
    expect(badQuery.body).toMatchObject({
      code: "invalid_request",
      details: { issues: [{ path: ["q"], code: "invalid_type" }] },
    });
  });
});

suite("idParam", () => {
  const app = appWithHandler();
  app.get("/:id", idParam(), (c) =>
    c.json({ id: c.req.valid("param" as never) })
  );
  app.get("/:id/relations/:relationId", idParams("id", "relationId"), (c) =>
    c.json(c.req.valid("param"))
  );

  it("coerces positive integer params and rejects non-positive, fractional, or non-numeric params with 400", async () => {
    expect(await call(app, "/42")).toEqual({
      status: 200,
      body: { id: { id: 42 } },
    });
    expect(await call(app, "/7/relations/9")).toEqual({
      status: 200,
      body: { id: 7, relationId: 9 },
    });

    for (const path of ["/abc", "/0", "/-3", "/1.5", "/7/relations/abc"]) {
      const { status, body } = await call(app, path);
      expect(status, path).toBe(400);
      expect(errorSchema.parse(body).error).toMatch(/Invalid path parameter/);
    }
  });
});

suite("jsonErrorHandler", () => {
  it("formats HTTPExceptions (message, fallback, custom response) and hides unexpected errors behind a generic 500", async () => {
    spyOn(console, "warn").mockImplementation(() => {});
    spyOn(console, "error").mockImplementation(() => {});

    const app = appWithHandler();
    app.get("/msg", () => {
      throw new HTTPException(404, { message: "Track not found" });
    });
    app.get("/fallback", () => {
      throw new HTTPException(401);
    });
    app.get("/custom", () => {
      throw new HTTPException(429, {
        res: new Response("slow down", { status: 429 }),
      });
    });
    app.get("/boom", () => {
      throw new Error("connection terminated unexpectedly");
    });

    expect(await call(app, "/msg")).toEqual({
      status: 404,
      body: { error: "Track not found" },
    });
    expect(await call(app, "/fallback")).toEqual({
      status: 401,
      body: { error: defaultErrorMessage(401) },
    });

    const custom = await app.request("/custom");
    expect(custom.status).toBe(429);
    expect(await custom.text()).toBe("slow down");

    const boom = await call(app, "/boom");
    expect(boom.status).toBe(500);
    expect(boom.body).toEqual({ error: "Internal Server Error" });
    expect(errorSchema.safeParse(boom.body).success).toBe(true);
  });
});
