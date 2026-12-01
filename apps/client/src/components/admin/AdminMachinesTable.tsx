import { PageLinks } from "@/components/tables/PageLinks";
import type { InstanceMachinesPage } from "@workspace/api/api";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@workspace/ui/components/table";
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

  return (
    <>
      <div className="hidden md:block">
        <Table variant="entity">
          <TableHeader>
            <TableRow>
              <TableHead>Owner</TableHead>
              <TableHead>Machine</TableHead>
              <TableHead>Platform</TableHead>
              <TableHead>Version</TableHead>
              <TableHead>Last seen</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((machine) => (
              <TableRow key={machine.id}>
                <TableCell>{machine.owner.name}</TableCell>
                <TableCell>{machine.name}</TableCell>
                <TableCell>{machine.platform}</TableCell>
                <TableCell>{machine.appVersion}</TableCell>
                <TableCell>{format.relative(machine.lastSeenAt)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <div
        role="list"
        aria-label="Machines"
        data-slot="admin-machines-mobile-cards"
        className="divide-y divide-rule border-t border-b border-rule md:hidden"
      >
        {items.map((machine) => (
          <div
            key={machine.id}
            role="listitem"
            className="space-y-1 bg-paper py-3"
          >
            <div className="flex min-w-0 items-baseline justify-between gap-2">
              <span className="truncate text-body font-medium text-ink">
                {machine.name}
              </span>
              <span className="shrink-0 font-mono text-micro text-ink-soft">
                {machine.platform}
              </span>
            </div>
            <p className="truncate text-small text-ink-soft">
              {machine.owner.name}
            </p>
            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-mono text-micro text-ink-soft tabular-nums">
              <span>{machine.appVersion}</span>
              <span aria-hidden className="text-ink-faint">
                ·
              </span>
              <span>Last seen {format.relative(machine.lastSeenAt)}</span>
            </div>
          </div>
        ))}
      </div>

      <PageLinks page={page} pageSize={pageSize} rowCount={total} />
    </>
  );
}
