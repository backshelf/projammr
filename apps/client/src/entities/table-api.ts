import type { PageResult } from "@/components/tables/generic-table-types";
import type {
  BulkLabelChange,
  BulkLabelled,
  BulkPatched,
  BulkRemoved,
  BulkSelection,
  MovePreview,
  TableEntityApi,
} from "@/entities/api";
import type {
  CollectionBulkPatch,
  CollectionPatch,
  CollectionsPageQuery,
  CreatedCollection,
  CreatedSession,
  CreatedTrack,
  Label,
  ListCollection,
  ListSession,
  ListTrack,
  MoveReport,
  NewCollection,
  NewSession,
  NewTrack,
  SessionBulkPatch,
  SessionPatch,
  SessionsPageQuery,
  TrackBulkPatch,
  TrackPatch,
  TracksPageQuery,
} from "@workspace/api/api";
import {
  toActionOutcome,
  toActionResult,
} from "@workspace/api/lib/action-result";
import type { ApiClient } from "@workspace/api/lib/authed-client";

type ApiResponse<T> = {
  data?: T;
  error?: unknown;
  response: Response;
};

type TableEntityEndpoints<Row, New, Patch, BulkPatch, Query, PageRow> = {
  singular: string;
  plural: string;
  patch: (
    api: ApiClient,
    id: string,
    body: Patch
  ) => Promise<ApiResponse<Record<string, unknown>>>;
  remove: (api: ApiClient, id: string) => Promise<ApiResponse<unknown>>;
  create: (api: ApiClient, body: New) => Promise<ApiResponse<Row>>;
  bulkPatch: (
    api: ApiClient,
    body: {
      projectId: number;
      selection: BulkSelection;
      patch: BulkPatch;
      expected?: BulkPatch;
    }
  ) => Promise<ApiResponse<BulkPatched>>;
  bulkRemove: (
    api: ApiClient,
    body: { projectId: number; selection: BulkSelection }
  ) => Promise<ApiResponse<BulkRemoved>>;
  bulkSetLabels: (
    api: ApiClient,
    body: {
      projectId: number;
      selection: BulkSelection;
    } & BulkLabelChange
  ) => Promise<ApiResponse<BulkLabelled>>;
  bulkMove: (
    api: ApiClient,
    body: {
      projectId: number;
      selection: BulkSelection;
      targetProjectId: number;
    }
  ) => Promise<ApiResponse<{ moved: number } & MoveReport>>;
  move: (
    api: ApiClient,
    id: string,
    body: { projectId: number }
  ) => Promise<ApiResponse<MoveReport>>;
  movePreview: (
    api: ApiClient,
    id: string,
    body: { projectId: number }
  ) => Promise<ApiResponse<MovePreview>>;
  bulkMovePreview: (
    api: ApiClient,
    body: {
      projectId: number;
      selection: BulkSelection;
      targetProjectId: number;
    }
  ) => Promise<ApiResponse<MovePreview>>;
  setLabels: (
    api: ApiClient,
    id: string,
    body: { labelIds?: number[]; names?: string[] }
  ) => Promise<ApiResponse<Label[]>>;
  page: (
    api: ApiClient,
    projectId: string,
    query: Query & { page: number; pageSize?: number }
  ) => Promise<ApiResponse<PageResult<PageRow>>>;
};

function buildTableEntityApi<Row, New, Patch, BulkPatch, Query, PageRow>(
  endpoints: TableEntityEndpoints<Row, New, Patch, BulkPatch, Query, PageRow>
): TableEntityApi<Row, New, Patch, BulkPatch, Query, PageRow> {
  return {
    async patch(api, id, body) {
      return toActionResult(
        await endpoints.patch(api, String(id), body),
        "Failed to save"
      );
    },
    async remove(api, id) {
      return toActionOutcome(
        await endpoints.remove(api, String(id)),
        `Failed to delete ${endpoints.singular}`,
        { ok: true } as const
      );
    },
    async create(api, payload) {
      return toActionResult(
        await endpoints.create(api, payload),
        `Failed to create ${endpoints.singular}`
      );
    },
    async bulkPatch(api, projectId, selection, patch, expected) {
      return toActionResult(
        await endpoints.bulkPatch(api, {
          projectId: Number(projectId),
          selection,
          patch,
          expected,
        }),
        "Failed to update rows"
      );
    },
    async bulkRemove(api, projectId, selection) {
      return toActionResult(
        await endpoints.bulkRemove(api, {
          projectId: Number(projectId),
          selection,
        }),
        "Failed to delete rows"
      );
    },
    async bulkSetLabels(api, projectId, selection, labels) {
      return toActionResult(
        await endpoints.bulkSetLabels(api, {
          projectId: Number(projectId),
          selection,
          ...labels,
        }),
        "Failed to update labels"
      );
    },
    async bulkMove(api, projectId, selection, targetProjectId) {
      return toActionResult(
        await endpoints.bulkMove(api, {
          projectId: Number(projectId),
          selection,
          targetProjectId,
        }),
        "Failed to move rows"
      );
    },
    async move(api, id, projectId) {
      return toActionResult<MoveReport>(
        await endpoints.move(api, String(id), { projectId }),
        "Failed to move",
        {
          messages: {
            403: "You need edit access in both projects to move this",
          },
        }
      );
    },
    async movePreview(api, id, projectId) {
      return toActionResult(
        await endpoints.movePreview(api, String(id), { projectId }),
        "Failed to check the move"
      );
    },
    async bulkMovePreview(api, projectId, selection, targetProjectId) {
      return toActionResult(
        await endpoints.bulkMovePreview(api, {
          projectId: Number(projectId),
          selection,
          targetProjectId,
        }),
        "Failed to check the move"
      );
    },
    async setLabels(api, id, input) {
      return toActionResult(
        await endpoints.setLabels(api, String(id), input),
        "Failed to set labels"
      );
    },
    async page(api, projectId, query) {
      return toActionResult(
        await endpoints.page(api, String(projectId), query),
        `Failed to fetch ${endpoints.plural}`
      );
    },
  };
}

/**
 * Strongly typed OpenAPI table entity adapters. Each resource binds its exact
 * `openapi-fetch` paths so TypeScript verifies every path, query, and request
 * body against the generated OpenAPI specification with no escape casts.
 */
export const TABLE_ENTITY_APIS: {
  collections: TableEntityApi<
    CreatedCollection,
    NewCollection,
    CollectionPatch,
    CollectionBulkPatch,
    CollectionsPageQuery,
    ListCollection
  >;
  tracks: TableEntityApi<
    CreatedTrack,
    NewTrack,
    TrackPatch,
    TrackBulkPatch,
    TracksPageQuery,
    ListTrack
  >;
  sessions: TableEntityApi<
    CreatedSession,
    NewSession,
    SessionPatch,
    SessionBulkPatch,
    SessionsPageQuery,
    ListSession
  >;
} = {
  collections: buildTableEntityApi({
    singular: "collection",
    plural: "collections",
    patch: (api, id, body) =>
      api.PATCH("/api/collections/{id}", { params: { path: { id } }, body }),
    remove: (api, id) =>
      api.DELETE("/api/collections/{id}", { params: { path: { id } } }),
    create: (api, body) => api.POST("/api/collections", { body }),
    bulkPatch: (api, body) => api.PATCH("/api/collections/bulk", { body }),
    bulkRemove: (api, body) => api.DELETE("/api/collections/bulk", { body }),
    bulkSetLabels: (api, body) =>
      api.PATCH("/api/collections/bulk/labels", { body }),
    bulkMove: (api, body) => api.POST("/api/collections/bulk/move", { body }),
    move: (api, id, body) =>
      api.POST("/api/collections/{id}/move", {
        params: { path: { id } },
        body,
      }),
    movePreview: (api, id, body) =>
      api.POST("/api/collections/{id}/move/preview", {
        params: { path: { id } },
        body,
      }),
    bulkMovePreview: (api, body) =>
      api.POST("/api/collections/bulk/move/preview", { body }),
    setLabels: (api, id, body) =>
      api.PUT("/api/collections/{id}/labels", {
        params: { path: { id } },
        body,
      }),
    page: (api, id, query) =>
      api.GET("/api/projects/{id}/collections/paginated", {
        params: { path: { id }, query },
      }),
  }),
  tracks: buildTableEntityApi({
    singular: "track",
    plural: "tracks",
    patch: (api, id, body) =>
      api.PATCH("/api/tracks/{id}", { params: { path: { id } }, body }),
    remove: (api, id) =>
      api.DELETE("/api/tracks/{id}", { params: { path: { id } } }),
    create: (api, payload) =>
      api.POST("/api/tracks", {
        body: { ...payload, projectId: Number(payload.projectId) },
      }),
    bulkPatch: (api, body) => api.PATCH("/api/tracks/bulk", { body }),
    bulkRemove: (api, body) => api.DELETE("/api/tracks/bulk", { body }),
    bulkSetLabels: (api, body) =>
      api.PATCH("/api/tracks/bulk/labels", { body }),
    bulkMove: (api, body) => api.POST("/api/tracks/bulk/move", { body }),
    move: (api, id, body) =>
      api.POST("/api/tracks/{id}/move", { params: { path: { id } }, body }),
    movePreview: (api, id, body) =>
      api.POST("/api/tracks/{id}/move/preview", {
        params: { path: { id } },
        body,
      }),
    bulkMovePreview: (api, body) =>
      api.POST("/api/tracks/bulk/move/preview", { body }),
    setLabels: (api, id, body) =>
      api.PUT("/api/tracks/{id}/labels", { params: { path: { id } }, body }),
    page: (api, id, query) =>
      api.GET("/api/projects/{id}/tracks/paginated", {
        params: { path: { id }, query },
      }),
  }),
  sessions: buildTableEntityApi({
    singular: "session",
    plural: "sessions",
    patch: (api, id, body) =>
      api.PATCH("/api/sessions/{id}", { params: { path: { id } }, body }),
    remove: (api, id) =>
      api.DELETE("/api/sessions/{id}", { params: { path: { id } } }),
    create: (api, body) => api.POST("/api/sessions", { body }),
    bulkPatch: (api, body) => api.PATCH("/api/sessions/bulk", { body }),
    bulkRemove: (api, body) => api.DELETE("/api/sessions/bulk", { body }),
    bulkSetLabels: (api, body) =>
      api.PATCH("/api/sessions/bulk/labels", { body }),
    bulkMove: (api, body) => api.POST("/api/sessions/bulk/move", { body }),
    move: (api, id, body) =>
      api.POST("/api/sessions/{id}/move", { params: { path: { id } }, body }),
    movePreview: (api, id, body) =>
      api.POST("/api/sessions/{id}/move/preview", {
        params: { path: { id } },
        body,
      }),
    bulkMovePreview: (api, body) =>
      api.POST("/api/sessions/bulk/move/preview", { body }),
    setLabels: (api, id, body) =>
      api.PUT("/api/sessions/{id}/labels", { params: { path: { id } }, body }),
    page: (api, id, query) =>
      api.GET("/api/projects/{id}/sessions/paginated", {
        params: { path: { id }, query },
      }),
  }),
};
