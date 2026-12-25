"use client";

import type { TableActionResult } from "@/components/tables/generic-table-types";
import type { TrashRow } from "@/components/trash/trash-row";
import { toastActionResult } from "@/lib/action-toast";
import { pluralizeCount } from "@workspace/session-diff/format";
import { Button } from "@workspace/ui/components/button";
import { ConfirmDeleteDialog } from "@workspace/ui/components/confirm-delete-dialog";
import {
  Row,
  RowMain,
  RowMeta,
  RowTitle,
  Rows,
} from "@workspace/ui/components/layout/rows";
import { SectionHead } from "@workspace/ui/components/layout/section-head";
import { useEffect, useRef, useState } from "react";

type TrashCommand = (rows: readonly TrashRow[]) => Promise<TableActionResult>;

/**
 * What is in a trash, last deleted first, each with its way back and its way
 * out. The rows are the server's: a command refreshes the route, which takes
 * what it acted on off the list.
 */
export function TrashList({
  label,
  rows,
  restore,
  purge,
}: {
  label: string;
  rows: readonly TrashRow[];
  restore: TrashCommand;
  /** Deletes for good, once its confirm has been answered. */
  purge: TrashCommand;
}) {
  const [busy, setBusy] = useState(false);
  // Held while the confirm closes, so its copy does not change as it leaves.
  const [purging, setPurging] = useState<{
    rows: readonly TrashRow[];
    open: boolean;
  } | null>(null);
  const sectionRef = useRef<HTMLElement>(null);
  const actedRef = useRef(false);

  // The button that was pressed leaves with its row, so the list takes focus.
  useEffect(() => {
    if (!actedRef.current) return;
    actedRef.current = false;
    if (document.activeElement === document.body) sectionRef.current?.focus();
  }, [rows]);

  const run = async (command: TrashCommand, on: readonly TrashRow[]) => {
    setBusy(true);
    try {
      actedRef.current = true;
      toastActionResult(await command(on));
    } finally {
      setBusy(false);
    }
  };

  const only = purging?.rows.length === 1 ? purging.rows[0] : undefined;

  return (
    <section
      ref={sectionRef}
      tabIndex={-1}
      aria-label={"Trash"}
      className="outline-none"
    >
      <SectionHead
        count={rows.length > 0 ? rows.length : undefined}
        action={
          rows.length > 1 ? (
            <div className="flex items-center gap-1">
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => void run(restore, rows)}
              >
                Restore all
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="text-danger"
                disabled={busy}
                onClick={() => setPurging({ rows, open: true })}
              >
                Delete all for good
              </Button>
            </div>
          ) : undefined
        }
      >
        {label}
      </SectionHead>
      {rows.length === 0 ? (
        <p className="border-t border-rule py-4 text-small text-ink-soft">
          Nothing in the trash.
        </p>
      ) : (
        <Rows as="ul" className="border-b border-rule">
          {rows.map((row) => (
            <Row key={row.key} as="li" className="flex-wrap gap-y-1.5">
              <RowMain className="basis-56">
                <RowTitle title={row.title}>{row.title}</RowTitle>
                <RowMeta className="whitespace-normal">{row.meta}</RowMeta>
              </RowMain>
              <div className="flex shrink-0 items-center gap-1">
                <Button
                  variant="outline"
                  size="sm"
                  aria-label={`Restore ${row.title}`}
                  disabled={busy}
                  onClick={() => void run(restore, [row])}
                >
                  Restore
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-danger"
                  aria-label={`Delete for good: ${row.title}`}
                  disabled={busy}
                  onClick={() => setPurging({ rows: [row], open: true })}
                >
                  Delete for good
                </Button>
              </div>
            </Row>
          ))}
        </Rows>
      )}
      <ConfirmDeleteDialog
        open={purging?.open ?? false}
        onOpenChange={(open) =>
          setPurging((current) => current && { ...current, open })
        }
        title={
          only
            ? `Delete ${only.title} for good?`
            : `Delete all ${purging?.rows.length ?? 0} for good?`
        }
        description={
          only?.loss ??
          `${pluralizeCount(purging?.rows.length ?? 0, "item")} and everything kept to restore them are deleted. This cannot be undone.`
        }
        confirmLabel="Delete for good"
        pendingLabel="Deleting…"
        onConfirm={() => run(purge, purging?.rows ?? [])}
      />
    </section>
  );
}
