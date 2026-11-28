import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { format, resolveConfig } from "prettier";
import { beforeAll, describe, expect, it } from "bun:test";
import type { z } from "zod";
import { entityModules } from "../src/entities/index.js";
import {
  buildEnumsSource,
  buildOpenApiDocument,
  FILTER_PARAMS,
} from "./generate-api.js";

type Operation = { operationId?: unknown; tags?: unknown; summary?: unknown };
type PathItem = Record<string, Operation | unknown>;

const METHODS = [
  "get",
  "put",
  "post",
  "delete",
  "patch",
  "options",
  "head",
  "trace",
] as const;

describe("the generated OpenAPI document", () => {
  let paths: Record<string, PathItem>;

  beforeAll(async () => {
    const document = await buildOpenApiDocument();
    paths = document.paths as Record<string, PathItem>;
  });

  const operations = (): { path: string; method: string; op: Operation }[] =>
    Object.entries(paths).flatMap(([path, item]) =>
      METHODS.filter((method) => item[method]).map((method) => ({
        path,
        method,
        op: item[method] as Operation,
      }))
    );

  it("gives every route a unique operationId", () => {
    const ops = operations();
    expect(ops.length).toBeGreaterThan(0);

    const missing = ops
      .filter(({ op }) => typeof op.operationId !== "string" || !op.operationId)
      .map(({ method, path }) => `${method.toUpperCase()} ${path}`);
    expect(missing).toEqual([]);

    const seen = new Map<string, string[]>();
    for (const { path, method, op } of ops) {
      const id = String(op.operationId);
      seen.set(id, [
        ...(seen.get(id) ?? []),
        `${method.toUpperCase()} ${path}`,
      ]);
    }
    const collisions = Object.fromEntries(
      [...seen].filter(([, routes]) => routes.length > 1)
    );
    expect(collisions).toEqual({});
  });
});

describe("the generated enums", () => {
  it("emits every listing's filter params, each one a param its paginated route takes", () => {
    const listed = entityModules().flatMap((m) => (m.list ? [m] : []));
    expect(FILTER_PARAMS.map((list) => list.name)).toEqual(
      listed.map((m) => `${m.kind.toUpperCase()}_FILTER_PARAMS`)
    );
    for (const { list } of listed) {
      const params = Object.keys((list!.querySchema as z.ZodObject).shape);
      expect(params).toEqual(expect.arrayContaining([...list!.filterParams]));
    }
  });

  it("matches the committed packages/api/src/enums.ts", async () => {
    const filePath = resolve(
      dirname(fileURLToPath(import.meta.url)),
      "../../../packages/api/src/enums.ts"
    );
    const config = await resolveConfig(filePath);
    const expected = await format(buildEnumsSource(), {
      ...config,
      filepath: filePath,
    });

    expect(await readFile(filePath, "utf8")).toEqual(expected);
  });
});
