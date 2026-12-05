import {
  AdminMachinesTableClient,
  type AdminMachineRow,
} from "@/components/admin/AdminMachinesTableClient";
import type { InstanceMachinesPage } from "@workspace/api/api";
import type { Formatters } from "@workspace/ui/lib/formatters";

/**
 * One page of every account's dit machines, most recently seen first: whose
 * each is, its platform, dit version and last beat. Read-only; an admin who
 * needs a machine gone asks its owner, whose Devices settings carry Remove.
 */
export function AdminMachinesTable({
  data,
  page,
  pageSize,
  format,
}: {
  data: InstanceMachinesPage;
  page: number;
  pageSize: number;
  format: Pick<Formatters, "relative">;
}) {
  const { items, total } = data;

  if (total === 0) {
    return (
      <p className="text-small text-ink-soft">
        No machine has signed in to dit on this instance yet.
      </p>
    );
  }

  const rows: AdminMachineRow[] = items.map((machine) => ({
    id: machine.id,
    name: machine.name,
    ownerName: machine.owner.name,
    platform: machine.platform,
    appVersion: machine.appVersion,
    lastSeenAt: machine.lastSeenAt,
    lastSeenRelative: format.relative(machine.lastSeenAt),
  }));

  return (
    <AdminMachinesTableClient
      items={rows}
      page={page}
      pageSize={pageSize}
      total={total}
    />
  );
}
