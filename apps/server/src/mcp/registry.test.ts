import { describe, expect, it, spyOn } from "bun:test";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import {
  restoreInstancePolicy,
  stubInstancePolicy,
} from "../test/instance-policy.js";
import { authInfoFor, type Actor, type Scope } from "./actor.js";
import { isValidToolAuth } from "./authorize.js";
import { createMcpHandlerFor } from "./registry.js";
import { defineResource, defineTool, type AnyToolSpec } from "./spec.js";
import { TOOLS } from "./tools/index.js";

function actorFor(scopes: Scope[]): Actor {
  return {
    id: "registry-test-user",
    name: "Registry test",
    scopes: new Set(scopes),
    user: {} as Actor["user"],
  };
}

const readTool = defineTool({
  name: "read_thing",
  title: "Read thing",
  description: "Reads a fixture thing.",
  scope: "read",
  auth: { kind: "actor" },
  input: z.object({}),
  output: z.object({ value: z.string() }),
  run: async () => ({ value: "ok" }),
});

const writeTool = defineTool({
  name: "write_thing",
  title: "Write thing",
  description: "Writes a fixture thing.",
  scope: "write",
  auth: { kind: "actor" },
  input: z.object({}),
  output: z.object({ value: z.string() }),
  run: async () => ({ value: "written" }),
});

const missingTool = defineTool({
  name: "missing_thing",
  title: "Missing thing",
  description: "Always answers 404.",
  scope: "read",
  auth: { kind: "actor" },
  input: z.object({}),
  output: z.object({ value: z.string() }),
  run: async () => {
    throw new HTTPException(404, { message: "thing not found" });
  },
});

const createdAt = new Date("2026-09-17T10:00:00.000Z");

const datedTool = defineTool({
  name: "dated_thing",
  title: "Dated thing",
  description: "Answers a row carrying a timestamp.",
  scope: "read",
  auth: { kind: "actor" },
  input: z.object({ since: z.date().optional() }),
  output: z.object({ createdAt: z.date() }),
  run: async () => ({ createdAt }),
});

const strictFilterTool = defineTool({
  name: "strict_filter_thing",
  title: "Strict filter thing",
  description: "Takes fixed filter keys.",
  scope: "read",
  auth: { kind: "actor" },
  input: z.object({
    projectId: z.number().int(),
    status: z.number().int().optional(),
  }),
  output: z.object({ ok: z.boolean() }),
  run: async () => ({ ok: true }),
});

const looseFilterTool = defineTool({
  name: "loose_filter_thing",
  title: "Loose filter thing",
  description:
    "Intersects a base object with a loose custom-field query schema.",
  scope: "read",
  auth: { kind: "actor" },
  input: z.object({ projectId: z.number().int() }).and(
    z
      .object({
        status: z.number().int().optional(),
        collection: z.number().int().optional(),
      })
      .loose()
  ),
  output: z.object({ received: z.record(z.string(), z.unknown()) }),
  run: async (_actor, input) => ({
    received: input as Record<string, unknown>,
  }),
});

const FIXTURE_TOOLS: AnyToolSpec[] = [
  readTool,
  writeTool,
  missingTool,
  datedTool,
  strictFilterTool,
  looseFilterTool,
];
const handler = createMcpHandlerFor(FIXTURE_TOOLS, []);

type JsonRpcResponse = {
  result?: {
    tools?: { name: string; inputSchema?: unknown; outputSchema?: unknown }[];
    isError?: boolean;
    content?: { text: string }[];
    structuredContent?: unknown;
  };
};

async function send(
  actor: Actor,
  method: "tools/list" | "tools/call",
  params: Record<string, unknown> = {}
): Promise<{ status: number; body: JsonRpcResponse }> {
  const name = typeof params.name === "string" ? params.name : undefined;
  const request = new Request("http://localhost/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": "2026-07-28",
      "mcp-method": method,
      ...(name ? { "mcp-name": name } : {}),
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method,
      params: {
        ...params,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": "2026-07-28",
          "io.modelcontextprotocol/clientInfo": { name: "test", version: "0" },
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    }),
  });
  const res = await handler.fetch(request, {
    authInfo: authInfoFor(actor, { sub: actor.id }, "test-token"),
  });
  return { status: res.status, body: (await res.json()) as JsonRpcResponse };
}

const listTools = (actor: Actor) => send(actor, "tools/list");
const callTool = (actor: Actor, name: string, args: Record<string, unknown>) =>
  send(actor, "tools/call", { name, arguments: args });

describe("buildServer", () => {
  it("hides write tools when either the actor token or the instance policy withholds write scope", async () => {
    const expectedReadOnly = [
      "read_thing",
      "missing_thing",
      "dated_thing",
      "strict_filter_thing",
      "loose_filter_thing",
    ];
    expect(
      (await listTools(actorFor(["read"]))).body.result?.tools?.map(
        (t) => t.name
      )
    ).toEqual(expectedReadOnly);

    stubInstancePolicy({ integrations: { mcpToolGroups: ["read"] } });
    try {
      expect(
        (await listTools(actorFor(["read", "write"]))).body.result?.tools?.map(
          (t) => t.name
        )
      ).toEqual(expectedReadOnly);
    } finally {
      restoreInstancePolicy();
    }
  });

  it("returns structuredContent on success and isError with HTTP status on failure", async () => {
    const ok = await callTool(actorFor(["read"]), "read_thing", {});
    expect(ok.body.result?.isError).toBeUndefined();
    expect(ok.body.result?.structuredContent).toEqual({ value: "ok" });

    const err = await callTool(actorFor(["read"]), "missing_thing", {});
    expect(err.body.result?.isError).toBe(true);
    expect(err.body.result?.content?.[0]?.text).toContain("404");
  });

  it("advertises Date fields as ISO date-time strings and serialises Date outputs as ISO strings", async () => {
    const { body: listed } = await listTools(actorFor(["read"]));
    const dated = listed.result?.tools?.find((t) => t.name === "dated_thing");
    expect(dated?.inputSchema).toMatchObject({
      type: "object",
      properties: { since: { type: "string", format: "date-time" } },
    });
    expect(dated?.outputSchema).toMatchObject({
      type: "object",
      properties: { createdAt: { type: "string", format: "date-time" } },
    });

    const { body: called } = await callTool(
      actorFor(["read"]),
      "dated_thing",
      {}
    );
    expect(called.result?.structuredContent).toEqual({
      createdAt: createdAt.toISOString(),
    });
  });

  it("rejects unrecognized arguments on strict tools (including cf_ keys) and accepts valid cf_<id> keys on loose tools", async () => {
    const actor = actorFor(["read"]);

    const typo = await callTool(actor, "strict_filter_thing", {
      projectId: 1,
      statusId: 2,
    });
    expect(typo.body.result?.isError).toBe(true);
    expect(typo.body.result?.content?.[0]?.text).toContain('"statusId"');
    expect(typo.body.result?.content?.[0]?.text).toContain(
      "Valid keys: projectId, status."
    );

    const extraOnEmpty = await callTool(actor, "read_thing", { nope: 1 });
    expect(extraOnEmpty.body.result?.isError).toBe(true);
    expect(extraOnEmpty.body.result?.content?.[0]?.text).toContain(
      "This tool takes no arguments."
    );

    const okLoose = await callTool(actor, "loose_filter_thing", {
      projectId: 1,
      status: 2,
      cf_42: "high",
    });
    expect(okLoose.body.result?.isError).toBeUndefined();
    expect(okLoose.body.result?.structuredContent).toEqual({
      received: { projectId: 1, status: 2, cf_42: "high" },
    });

    const badLoose = await callTool(actor, "loose_filter_thing", {
      projectId: 1,
      statusId: 2,
      cf_abc: "nope",
    });
    expect(badLoose.body.result?.isError).toBe(true);
    expect(badLoose.body.result?.content?.[0]?.text).toContain('"statusId"');
    expect(badLoose.body.result?.content?.[0]?.text).toContain('"cf_abc"');
  });

  it("requires every registered MCP tool to declare a valid auth policy", () => {
    expect(TOOLS.length).toBeGreaterThan(0);
    for (const tool of TOOLS) {
      expect(
        isValidToolAuth(tool.auth),
        `tool "${tool.name}" must declare a valid auth policy`
      ).toBe(true);
    }
  });

  it("rejects tools missing or carrying malformed auth policies at definition and registration time", async () => {
    expect(() =>
      defineTool({
        name: "missing_auth",
        title: "Missing auth",
        description: "Missing auth policy.",
        scope: "read",
        input: z.object({}),
        output: z.object({ ok: z.boolean() }),
        run: async () => ({ ok: true }),
      } as unknown as Parameters<typeof defineTool>[0])
    ).toThrow(/declarative auth policy/);

    expect(() =>
      defineTool({
        name: "bad_role",
        title: "Bad role",
        description: "Malformed role.",
        scope: "read",
        auth: {
          kind: "project",
          role: "superuser",
          projectId: () => 1,
        },
        input: z.object({}),
        output: z.object({ ok: z.boolean() }),
        run: async () => ({ ok: true }),
      } as unknown as Parameters<typeof defineTool>[0])
    ).toThrow(/declarative auth policy/);

    const forged = {
      ...readTool,
      name: "forged_no_auth",
      auth: undefined,
    } as unknown as AnyToolSpec;
    const forgedHandler = createMcpHandlerFor([forged], []);
    const actor = actorFor(["read"]);
    const request = new Request("http://localhost/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2026-07-28",
        "mcp-method": "tools/list",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/list",
        params: {
          _meta: {
            "io.modelcontextprotocol/protocolVersion": "2026-07-28",
            "io.modelcontextprotocol/clientInfo": {
              name: "test",
              version: "0",
            },
            "io.modelcontextprotocol/clientCapabilities": {},
          },
        },
      }),
    });
    const res = await forgedHandler.fetch(request, {
      authInfo: authInfoFor(actor, { sub: actor.id }, "test-token"),
    });
    expect(res.status).toBe(500);
  });

  it("executes custom declarative auth before calling the tool handler", async () => {
    let handlerRan = false;
    const guarded = defineTool({
      name: "guarded_thing",
      title: "Guarded thing",
      description: "Refuses in auth before handler.",
      scope: "read",
      auth: {
        kind: "custom",
        authorize: () => {
          throw new HTTPException(403, { message: "Denied by policy" });
        },
      },
      input: z.object({}),
      output: z.object({ ok: z.boolean() }),
      run: async () => {
        handlerRan = true;
        return { ok: true };
      },
    });

    const guardedHandler = createMcpHandlerFor([guarded], []);
    const actor = actorFor(["read"]);
    const request = new Request("http://localhost/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2026-07-28",
        "mcp-method": "tools/call",
        "mcp-name": "guarded_thing",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "guarded_thing",
          arguments: {},
          _meta: {
            "io.modelcontextprotocol/protocolVersion": "2026-07-28",
            "io.modelcontextprotocol/clientInfo": {
              name: "test",
              version: "0",
            },
            "io.modelcontextprotocol/clientCapabilities": {},
          },
        },
      }),
    });
    const res = await guardedHandler.fetch(request, {
      authInfo: authInfoFor(actor, { sub: actor.id }, "test-token"),
    });
    const body = (await res.json()) as JsonRpcResponse;
    expect(body.result?.isError).toBe(true);
    expect(body.result?.content?.[0]?.text).toContain("403: Denied by policy");
    expect(handlerRan).toBe(false);
  });

  it("enforces mcpToolGroups on MCP resources when read is disabled", async () => {
    const sampleResource = defineResource({
      template: "projammr://sample",
      name: "sample",
      title: "Sample",
      description: "Sample fixture resource.",
      mimeType: "text/markdown",
      read: async () => "secret-resource",
    });
    const resourceHandler = createMcpHandlerFor([], [sampleResource]);
    const actor = actorFor(["read"]);

    const rpc = async (
      method: string,
      params: Record<string, unknown> = {}
    ) => {
      const req = new Request("http://localhost/mcp", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          "mcp-protocol-version": "2026-07-28",
          "mcp-method": method,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method,
          params: {
            ...params,
            _meta: {
              "io.modelcontextprotocol/protocolVersion": "2026-07-28",
              "io.modelcontextprotocol/clientInfo": {
                name: "test",
                version: "0",
              },
              "io.modelcontextprotocol/clientCapabilities": {},
            },
          },
        }),
      });
      const res = await resourceHandler.fetch(req, {
        authInfo: authInfoFor(actor, { sub: actor.id }, "test-token"),
      });
      return (await res.json()) as {
        result?: {
          resources?: { name: string }[];
          contents?: { text: string }[];
        };
        error?: { code?: number };
      };
    };

    stubInstancePolicy({ integrations: { mcpToolGroups: [] } });
    try {
      const listed = await rpc("resources/list");
      expect(listed.result?.resources ?? []).toHaveLength(0);

      const read = await rpc("resources/read", { uri: "projammr://sample" });
      expect(read.result).toBeUndefined();
      expect(read.error).toBeDefined();
    } finally {
      restoreInstancePolicy();
    }
  });

  it("caches compiled JSON Schemas per ToolSpec across multiple MCP requests", async () => {
    const cachedTool = defineTool({
      name: "cached_schema_tool",
      title: "Cached schema tool",
      description: "Verifies schema compilation is cached per ToolSpec.",
      scope: "read",
      auth: { kind: "actor" },
      input: z.object({ query: z.string().optional() }),
      output: z.object({ ok: z.boolean() }),
      run: async () => ({ ok: true }),
    });
    const handler = createMcpHandlerFor([cachedTool], []);
    const actor = actorFor(["read"]);
    const toJsonSchemaSpy = spyOn(z, "toJSONSchema");

    try {
      for (let i = 0; i < 3; i++) {
        const res = await handler.fetch(
          new Request("http://localhost/mcp", {
            method: "POST",
            headers: {
              "content-type": "application/json",
              accept: "application/json, text/event-stream",
              "mcp-protocol-version": "2026-07-28",
              "mcp-method": "tools/list",
            },
            body: JSON.stringify({
              jsonrpc: "2.0",
              id: i + 1,
              method: "tools/list",
              params: {
                _meta: {
                  "io.modelcontextprotocol/protocolVersion": "2026-07-28",
                  "io.modelcontextprotocol/clientInfo": {
                    name: "test",
                    version: "0",
                  },
                  "io.modelcontextprotocol/clientCapabilities": {},
                },
              },
            }),
          }),
          { authInfo: authInfoFor(actor, { sub: actor.id }, "test-token") }
        );
        expect(res.status).toBe(200);
      }

      // Input + output schemas compile once for the ToolSpec, not once per request.
      expect(toJsonSchemaSpy).toHaveBeenCalledTimes(2);
    } finally {
      toJsonSchemaSpy.mockRestore();
    }
  });
});
