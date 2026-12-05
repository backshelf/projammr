import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, mock } from "bun:test";

mock.module("server-only", () => ({}));

const { collectionColumns } = await import("./collection/columns");
const { sessionColumns } = await import("./session/columns");
const { trackColumns } = await import("./track/columns");

type OpenApiSpec = {
  paths: Record<string, { get?: { description?: string } }>;
};

const openApiSpec = JSON.parse(
  readFileSync(
    resolve(import.meta.dir, "../../../../apps/web/openapi/api.json"),
    "utf8"
  )
) as OpenApiSpec;

function serverSortKeys(path: string): Set<string> {
  const description = openApiSpec.paths[path]?.get?.description ?? "";
  const match = /Sort keys:\s*([^.]+)\./.exec(description);
  if (!match?.[1]) {
    throw new Error(
      `Missing "Sort keys:" list in OpenAPI description for ${path}`
    );
  }
  return new Set(match[1].split(",").map((key) => key.trim()));
}

type ColumnLike = {
  id?: string;
  accessorFn?: unknown;
  accessorKey?: unknown;
  enableSorting?: boolean;
};

function sortableColumnIds(columns: readonly ColumnLike[]): string[] {
  return columns.flatMap((col) => {
    const isAccessor =
      col.accessorFn !== undefined || col.accessorKey !== undefined;
    if (!isAccessor || col.enableSorting === false || !col.id) return [];
    return [col.id];
  });
}

describe("table sort column parity with server OpenAPI sort keys", () => {
  it("matches every sortable session column id to a server session sort key", () => {
    const allowed = serverSortKeys("/api/projects/{id}/sessions/paginated");
    const sortable = sortableColumnIds(sessionColumns(1, [], undefined, []));

    expect(sortable).toContain("daw");
    const unknown = sortable.filter((id) => !allowed.has(id));
    expect(unknown).toEqual([]);
  });

  it("matches every sortable track column id to a server track sort key", () => {
    const allowed = serverSortKeys("/api/projects/{id}/tracks/paginated");
    const sortable = sortableColumnIds(
      trackColumns(
        1,
        [],
        undefined,
        () => {},
        () => {}
      )
    );

    const unknown = sortable.filter((id) => !allowed.has(id));
    expect(unknown).toEqual([]);
  });

  it("matches every sortable collection column id to a server collection sort key", () => {
    const allowed = serverSortKeys("/api/projects/{id}/collections/paginated");
    const sortable = sortableColumnIds(collectionColumns(1, []));

    const unknown = sortable.filter((id) => !allowed.has(id));
    expect(unknown).toEqual([]);
  });
});
