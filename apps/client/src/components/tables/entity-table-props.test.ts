import {
  assembleEntityTableProps,
  type EntityMutationHandlers,
  type EntityTableProps,
} from "@/components/tables/entity-table-props";
import type {
  EditableCellConfig,
  SavedViewsConfig,
} from "@/components/tables/generic-table-types";
import { entityModule } from "@/entities";
import type {
  EntityTableChild,
  EntityTableDefinition,
  EntityTableParts,
} from "@/entities/table-types";
import type { Label, ListSession, ListTrack, Status } from "@workspace/api/api";
import { createDataTableHelper } from "@workspace/ui/lib/table-config";
import { describe, expect, it } from "bun:test";

const trackHelper = createDataTableHelper<ListTrack>();
const trackColumns = trackHelper.columns([
  trackHelper.accessor((row) => row.title, { id: "title", header: "Title" }),
  trackHelper.accessor((row) => row.priority, {
    id: "priority",
    header: "Priority",
  }),
  trackHelper.accessor((row) => row.isrc, { id: "isrc", header: "ISRC" }),
]);

const editableCells: Record<string, EditableCellConfig> = {
  priority: { type: "priority" },
};

const trackRow = (id: number, title: string) => ({ id, title }) as ListTrack;

const trackParts: EntityTableParts<ListTrack, EntityTableChild["track"]> = {
  columns: trackColumns,
  editableCells,
  mutationOptions: { saveField: async () => undefined },
};

const partsOfTrack = () => trackParts;

const trackDefinition: EntityTableDefinition<"track"> = {
  kind: "track",
  identityField: "title",
  searchedFields: () => [],
  href: (row, projectId, scope) =>
    scope?.collectionId != null
      ? `/project/${projectId}/collection/${scope.collectionId}/track/${row.id}`
      : `/project/${projectId}/track/${row.id}`,
  toPeekRow: (row) => ({ id: row.id, title: row.title, subtitle: "peeked" }),
  pageQuery: (view, scope) => ({ q: view.q, collection: scope?.collectionId }),
  useParts: partsOfTrack,
};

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

const statuses = [{ id: 1, name: "Demo" }] as Status[];
const projectLabels = [{ id: 1, name: "Demo" }] as Label[];

const trackProps: EntityTableProps<"track"> = {
  kind: "track",
  rows: [trackRow(11, "Kick")],
  rowCount: 42,
  projectId: 4,
  statuses,
  projectLabels,
  scope: { collectionId: 7, collections: [] },
};

function assembleTrack(
  overrides: Partial<EntityTableProps<"track">> = {},
  settings: { pinnedIdentityColumn?: boolean } = {}
) {
  return assembleEntityTableProps({
    definition: trackDefinition,
    entity: entityModule("track"),
    parts: trackParts,
    mutations,
    savedViews,
    props: { ...trackProps, ...overrides },
    rowsPerLoad: 50,
    pinnedIdentityColumn: settings.pinnedIdentityColumn ?? true,
  });
}

describe("assembleEntityTableProps", () => {
  it("isolates embedded tables from page URL peek and saved views while preserving server paging and bulk labels", () => {
    const page = assembleTrack();
    expect(page.peek?.inUrl).toBe(true);
    expect(page.savedViews).toBe(savedViews);

    const embedded = assembleTrack({ embedded: true });
    expect(embedded.peek?.inUrl).toBe(false);
    expect(embedded.savedViews).toBeUndefined();
    expect(embedded.bulkLabels).toBe(projectLabels);
    expect(embedded.serverPage?.rowCount).toBe(42);
  });

  it("pins scope params onto serverPage for select-all safety and strips source scope from move destination links", () => {
    const row = trackRow(11, "Kick");
    const scoped = assembleTrack();
    expect(scoped.serverPage?.scopeParams).toEqual({ collection: "7" });
    expect(scoped.peek?.href(row)).toBe("/project/4/collection/7/track/11");
    expect(scoped.moveToProject?.hrefInProject(row, 9)).toBe(
      "/project/9/track/11"
    );
    expect(scoped.rowActions?.play?.(row)).toEqual({
      kind: "track",
      id: 11,
      title: "Kick",
      collectionId: 7,
    });

    const unscoped = assembleTrack({ scope: { collections: [] } });
    expect(unscoped.serverPage?.scopeParams).toEqual({});
    expect(assembleTrack({ rowCount: undefined }).serverPage).toBeUndefined();
  });

  it("respects tables.pinnedIdentityColumn while keeping peek titleField and omitting mutationOptions", () => {
    const unpinned = assembleTrack({}, { pinnedIdentityColumn: false });
    expect(unpinned.pinnedColumnId).toBeUndefined();
    expect(unpinned.peek?.titleField).toBe("title");
    expect("mutationOptions" in unpinned).toBe(false);
  });

  it("withholds bulk statuses and playback row actions for a kind without statuses", () => {
    const sessionHelper = createDataTableHelper<ListSession>();
    const sessionParts: EntityTableParts<ListSession, never> = {
      columns: sessionHelper.columns([
        sessionHelper.accessor((row) => row.name, {
          id: "name",
          header: "Name",
        }),
      ]),
      editableCells: {},
    };
    const partsOfSession = () => sessionParts;
    const props = assembleEntityTableProps({
      definition: {
        kind: "session",
        identityField: "name",
        searchedFields: () => [],
        href: (row, projectId) => `/project/${projectId}/session/${row.id}`,
        toPeekRow: (row) => ({ id: row.id, title: row.name }),
        pageQuery: (view) => ({ q: view.q }),
        useParts: partsOfSession,
      },
      entity: entityModule("session"),
      parts: sessionParts,
      mutations,
      savedViews,
      props: {
        kind: "session",
        rows: [],
        rowCount: 3,
        projectId: 4,
        statuses,
        scope: { tracks: [], daws: [], machines: [] },
      },
      rowsPerLoad: 50,
      pinnedIdentityColumn: true,
    });

    expect(props.bulkStatuses).toBeUndefined();
    expect(props.rowActions?.play).toBeUndefined();
    expect(props.pinnedColumnId).toBe("name");
  });
});
