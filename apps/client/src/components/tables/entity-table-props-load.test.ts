import { describe, expect, it, mock } from "bun:test";
import { createDataTableHelper } from "@workspace/ui/lib/table-config";
import type { ListCollection, ListTrack } from "@workspace/api/api";

import type {
  EntityMutationHandlers,
  EntityTableProps,
} from "@/components/tables/entity-table-props";
import type {
  PageResult,
  SavedViewsConfig,
} from "@/components/tables/generic-table-types";
import type { EntityTableDefinition } from "@/entities/table-types";
import type { EntityModule } from "@/entities/types";
import type { ActionError } from "@workspace/api/api";

function pageOf<Row>(rows: Row[]) {
  return { rows, rowCount: rows.length, pageSize: rows.length };
}

const trackRows = Array.from(
  { length: 60 },
  (_, i) => ({ id: i, title: `Track ${i}` }) as ListTrack
);
const collectionRows = Array.from(
  { length: 60 },
  (_, i) => ({ id: i, title: `Collection ${i}` }) as ListCollection
);

const trackPage = mock((): Promise<PageResult<ListTrack> | ActionError> =>
  Promise.resolve(pageOf(trackRows))
);
const collectionPage = mock(
  (): Promise<PageResult<ListCollection> | ActionError> =>
    Promise.resolve(pageOf(collectionRows))
);

const realApi = await import("@/entities/api");
mock.module("@/entities/api", () => ({
  ...realApi,
  ENTITY_API: {
    ...realApi.ENTITY_API,
    track: { ...realApi.ENTITY_API.track, page: trackPage },
    collection: { ...realApi.ENTITY_API.collection, page: collectionPage },
  },
}));

const { assembleEntityTableProps } =
  await import("@/components/tables/entity-table-props");

function fakeEntity<K extends "track" | "collection">(
  plural: string
): EntityModule<K> {
  return {
    nouns: { singular: plural.replace(/s$/, ""), plural },
    hasStatus: false,
    labelOf: () => "",
  } as unknown as EntityModule<K>;
}

const mutations: EntityMutationHandlers = {
  onCellSave: async () => true,
  onBulkPatch: async () => ({ ok: true }),
  onBulkDelete: async () => ({ ok: true }),
  onBulkSetLabels: async () => ({ ok: true }),
  onBulkMove: async () => ({ ok: true }),
  onRowDelete: async () => ({ ok: true }),
};

const savedViews: SavedViewsConfig = {
  views: [],
  me: "user-1",
  onSave: async () => true,
  onDelete: async () => true,
  onEdit: async () => true,
  onShare: async () => true,
  defaultViewId: null,
  onSetDefault: async () => true,
  onClearDefault: async () => true,
};

const trackHelper = createDataTableHelper<ListTrack>();
const partsOfTrack = () => ({ columns: trackHelper.columns([]) });
const trackDefinition: EntityTableDefinition<"track"> = {
  kind: "track",
  identityField: "title",
  searchedFields: () => [],
  href: (row, projectId) => `/project/${projectId}/track/${row.id}`,
  toPeekRow: (row) => ({ id: row.id, title: row.title }),
  pageQuery: (view, scope) => ({
    q: view.q,
    collection: scope?.collectionId,
  }),
  useParts: partsOfTrack,
};

const collectionHelper = createDataTableHelper<ListCollection>();
const partsOfCollection = () => ({ columns: collectionHelper.columns([]) });
const collectionDefinition: EntityTableDefinition<"collection"> = {
  kind: "collection",
  identityField: "title",
  searchedFields: () => [],
  href: (row, projectId) => `/project/${projectId}/collection/${row.id}`,
  toPeekRow: (row) => ({ id: row.id, title: row.title }),
  pageQuery: (view) => ({ q: view.q }),
  useParts: partsOfCollection,
};

describe("assembleEntityTableProps serverPage.load", () => {
  it("loads scoped pages via the kind's page endpoint", async () => {
    const props: EntityTableProps<"track"> = {
      kind: "track",
      rows: [],
      rowCount: 60,
      projectId: 4,
      scope: { collectionId: 7, collections: [] },
    };
    const { serverPage } = assembleEntityTableProps({
      definition: trackDefinition,
      entity: fakeEntity<"track">("tracks"),
      parts: { columns: trackHelper.columns([]) },
      mutations,
      savedViews,
      props,
      rowsPerLoad: 60,
      pinnedIdentityColumn: true,
    });

    const result = await serverPage!.load(1, {});
    expect(result.rows).toHaveLength(60);
    expect(trackPage).toHaveBeenCalledWith(expect.anything(), 4, {
      q: undefined,
      collection: 7,
      page: 1,
      pageSize: 60,
    });
  });

  it("loads later pages at page 1's own size rather than a setting changed since", async () => {
    const props: EntityTableProps<"collection"> = {
      kind: "collection",
      rows: [],
      rowCount: 200,
      pageSize: 50,
      projectId: 4,
      scope: {},
    };
    const { serverPage } = assembleEntityTableProps({
      definition: collectionDefinition,
      entity: fakeEntity<"collection">("collections"),
      parts: { columns: collectionHelper.columns([]) },
      mutations,
      savedViews,
      props,
      rowsPerLoad: 100,
      pinnedIdentityColumn: true,
    });

    await serverPage!.load(2, {});
    expect(collectionPage).toHaveBeenCalledWith(expect.anything(), 4, {
      q: undefined,
      page: 2,
      pageSize: 50,
    });
  });

  it("throws the server's message when the page read fails", async () => {
    trackPage.mockImplementationOnce(() =>
      Promise.resolve({ error: "Failed to fetch tracks" })
    );
    const props: EntityTableProps<"track"> = {
      kind: "track",
      rows: [],
      rowCount: 60,
      projectId: 4,
      scope: { collectionId: 7, collections: [] },
    };
    const { serverPage } = assembleEntityTableProps({
      definition: trackDefinition,
      entity: fakeEntity<"track">("tracks"),
      parts: { columns: trackHelper.columns([]) },
      mutations,
      savedViews,
      props,
      rowsPerLoad: 60,
      pinnedIdentityColumn: true,
    });

    await expect(serverPage!.load(1, {})).rejects.toThrow(
      "Failed to fetch tracks"
    );
  });
});
