"use client";

import { PageLinks } from "@/components/tables/PageLinks";
import { Input } from "@workspace/ui/components/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@workspace/ui/components/table";
import { useMemo, useState } from "react";

export type AdminMachineRow = {
  id: string;
  name: string;
  ownerName: string;
  platform: string;
  appVersion: string;
  lastSeenAt: string;
  lastSeenRelative: string;
};

type MachineSort = "lastSeen" | "name" | "owner" | "platform";

function seenMs(value: string): number {
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? 0 : ms;
}

export function AdminMachinesTableClient({
  items,
  page,
  pageSize,
  total,
}: {
  items: readonly AdminMachineRow[];
  page: number;
  pageSize: number;
  total: number;
}) {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<MachineSort>("lastSeen");

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = q
      ? items.filter(
          (machine) =>
            machine.name.toLowerCase().includes(q) ||
            machine.ownerName.toLowerCase().includes(q) ||
            machine.platform.toLowerCase().includes(q) ||
            machine.appVersion.toLowerCase().includes(q)
        )
      : [...items];

    filtered.sort((a, b) => {
      if (sort === "name") return a.name.localeCompare(b.name);
      if (sort === "owner") {
        return (
          a.ownerName.localeCompare(b.ownerName) || a.name.localeCompare(b.name)
        );
      }
      if (sort === "platform") {
        return (
          a.platform.localeCompare(b.platform) || a.name.localeCompare(b.name)
        );
      }
      return (
        seenMs(b.lastSeenAt) - seenMs(a.lastSeenAt) ||
        a.name.localeCompare(b.name)
      );
    });
    return filtered;
  }, [items, query, sort]);

  return (
    <>
      {items.length > 1 && (
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <Input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search machines…"
            aria-label="Search machines"
            className="h-8 max-w-xs flex-1 text-small coarse:min-h-11 coarse:text-lead"
          />
          <select
            value={sort}
            onChange={(event) => setSort(event.target.value as MachineSort)}
            aria-label="Sort machines"
            className="h-8 rounded-(--radius) border border-rule bg-paper px-2.5 text-small text-ink outline-hidden focus-visible:border-ink-soft coarse:min-h-11 coarse:text-lead"
          >
            <option value="lastSeen">Last seen</option>
            <option value="name">Name</option>
            <option value="owner">Owner</option>
            <option value="platform">Platform</option>
          </select>
        </div>
      )}

      {visible.length === 0 ? (
        <p className="border-t border-rule py-4 text-small text-ink-soft">
          No machines match.
        </p>
      ) : (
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
                {visible.map((machine) => (
                  <TableRow key={machine.id}>
                    <TableCell>{machine.ownerName}</TableCell>
                    <TableCell>{machine.name}</TableCell>
                    <TableCell>{machine.platform}</TableCell>
                    <TableCell>{machine.appVersion}</TableCell>
                    <TableCell>{machine.lastSeenRelative}</TableCell>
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
            {visible.map((machine) => (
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
                  {machine.ownerName}
                </p>
                <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-mono text-micro text-ink-soft tabular-nums">
                  <span>{machine.appVersion}</span>
                  <span aria-hidden className="text-ink-faint">
                    ·
                  </span>
                  <span>Last seen {machine.lastSeenRelative}</span>
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      <PageLinks page={page} pageSize={pageSize} rowCount={total} />
    </>
  );
}
