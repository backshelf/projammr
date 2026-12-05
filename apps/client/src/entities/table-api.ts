import type { PageResult } from "@/components/tables/generic-table-types";
import type { MovePreview, TableEntityApi } from "@/entities/api";
import type { Label, MoveReport } from "@workspace/api/api";
import {
  toActionOutcome,
  toActionResult,
} from "@workspace/api/lib/action-result";
import type { ApiClient } from "@workspace/api/lib/authed-client";

export type TableEntityResource = "collections" | "tracks" | "sessions";

type RawClient = {
  GET: (path: string, init: Record<string, unknown>) => Promise<unknown>;
  POST: (path: string, init: Record<string, unknown>) => Promise<unknown>;
  PATCH: (path: string, init: Record<string, unknown>) => Promise<unknown>;
  PUT: (path: string, init: Record<string, unknown>) => Promise<unknown>;
  DELETE: (path: string, init: Record<string, unknown>) => Promise<unknown>;
};

type ApiResponse<T> = {
  data?: T;
  error?: unknown;
  response: Response;
};

/**
 * Builds the shared CRUD, bulk, move, label, and pagination operations for a
 * table entity resource (`/api/{resource}/*` and
 * `/api/projects/{id}/{resource}/paginated`), avoiding per-kind boilerplate.
 */
export function createTableEntityApi<
  Row,
  New,
  Query extends Record<string, unknown>,
  PageRow = Row,
>({
  resource,
  singular,
  prepareCreate,
}: {
  resource: TableEntityResource;
  singular: string;
  prepareCreate?: (payload: New) => Record<string, unknown>;
}): TableEntityApi<Row, New, Query, PageRow> {
  const base = `/api/${resource}`;
  const item = `${base}/{id}`;
  const raw = (api: ApiClient) => api as unknown as RawClient;

  return {
    async patch(api, id, body) {
      const res = (await raw(api).PATCH(item, {
        params: { path: { id: String(id) } },
        body,
      })) as ApiResponse<Record<string, unknown>>;

      return toActionResult(res, "Failed to save");
    },

    async remove(api, id) {
      const res = (await raw(api).DELETE(item, {
        params: { path: { id: String(id) } },
      })) as ApiResponse<unknown>;

      return toActionOutcome(res, `Failed to delete ${singular}`, {
        ok: true,
      } as const);
    },

    async create(api, payload) {
      const res = (await raw(api).POST(base, {
        body: prepareCreate ? prepareCreate(payload) : payload,
      })) as ApiResponse<Row>;

      return toActionResult(res, `Failed to create ${singular}`);
    },

    async bulkPatch(api, projectId, selection, patch) {
      const res = (await raw(api).PATCH(`${base}/bulk`, {
        body: { projectId: Number(projectId), selection, patch },
      })) as ApiResponse<{ updated: number }>;

      return toActionResult(res, "Failed to update rows");
    },

    async bulkRemove(api, projectId, selection) {
      const res = (await raw(api).DELETE(`${base}/bulk`, {
        body: { projectId: Number(projectId), selection },
      })) as ApiResponse<{ deleted: number }>;

      return toActionResult(res, "Failed to delete rows");
    },

    async bulkSetLabels(api, projectId, selection, { add, remove }) {
      const res = (await raw(api).PATCH(`${base}/bulk/labels`, {
        body: { projectId: Number(projectId), selection, add, remove },
      })) as ApiResponse<{ updated: number }>;

      return toActionResult(res, "Failed to update labels");
    },

    async bulkMove(api, projectId, selection, targetProjectId) {
      const res = (await raw(api).POST(`${base}/bulk/move`, {
        body: {
          projectId: Number(projectId),
          selection,
          targetProjectId,
        },
      })) as ApiResponse<{ moved: number } & MoveReport>;

      return toActionResult(res, "Failed to move rows");
    },

    async move(api, id, projectId) {
      const res = (await raw(api).POST(`${item}/move`, {
        params: { path: { id: String(id) } },
        body: { projectId },
      })) as ApiResponse<MoveReport>;

      return toActionResult<MoveReport>(res, "Failed to move", {
        messages: { 403: "You need edit access in both projects to move this" },
      });
    },

    async movePreview(api, id, projectId) {
      const res = (await raw(api).POST(`${item}/move/preview`, {
        params: { path: { id: String(id) } },
        body: { projectId },
      })) as ApiResponse<MovePreview>;

      return toActionResult(res, "Failed to check the move");
    },

    async bulkMovePreview(api, projectId, selection, targetProjectId) {
      const res = (await raw(api).POST(`${base}/bulk/move/preview`, {
        body: {
          projectId: Number(projectId),
          selection,
          targetProjectId,
        },
      })) as ApiResponse<MovePreview>;

      return toActionResult(res, "Failed to check the move");
    },

    async setLabels(api, id, input) {
      const res = (await raw(api).PUT(`${item}/labels`, {
        params: { path: { id: String(id) } },
        body: input,
      })) as ApiResponse<Label[]>;

      return toActionResult(res, "Failed to set labels");
    },

    async page(api, projectId, query) {
      const res = (await raw(api).GET(
        `/api/projects/{id}/${resource}/paginated`,
        {
          params: {
            path: { id: String(projectId) },
            query,
          },
        }
      )) as ApiResponse<PageResult<PageRow>>;

      return toActionResult(res, `Failed to fetch ${resource}`);
    },
  };
}
