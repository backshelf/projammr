import type { Tx } from "../db/index.js";
import type { EntityModule } from "../entities/index.js";
import { logUpdate } from "../routes/activity-log.js";
import { activityContext, type Actor } from "./actor.js";

/**
 * Patches one entity row as the MCP caller, the same way `PATCH /:id` does:
 * the foreign ids the patch names must sit in the row's project, and the
 * change lands in the activity feed under the caller. The caller has already
 * gated `id` at editor and passes the project that gate resolved.
 *
 * When `tx` is supplied, reads and writes join that transaction; if
 * `afterCommit` is supplied, the activity write is deferred so a rolled-back
 * transaction leaves no stale activity entry behind.
 */
export async function patchEntityAs(
  actor: Actor,
  module: EntityModule,
  projectId: number,
  id: number,
  patch: unknown,
  tx?: Tx,
  afterCommit?: (() => Promise<void>)[]
) {
  await module.assertWritable(patch, projectId);
  const before = await module.row(id, tx);
  const after = await module.update(id, patch, tx);
  if (before) {
    const record = () =>
      logUpdate(
        activityContext(actor),
        module.kind,
        id,
        module.projectIdOfRow(after),
        before,
        after,
        module.activityIgnoredFields
      );
    if (afterCommit) {
      afterCommit.push(record);
    } else {
      await record();
    }
  }
  return after;
}
