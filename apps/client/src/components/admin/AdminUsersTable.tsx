"use client";

import { createResetLink, updateInstanceUser } from "@/actions/admin";
import {
  isOnlyEnabledAdmin,
  resetLinkDialogReducer,
} from "@/components/admin/admin-users-logic";
import CopyButton from "@/components/CopyButton";
import { SHEET_ROW, SheetCancelRow } from "@/components/dock/BottomSheet";
import { PageLinks } from "@/components/tables/PageLinks";
import { DotsVertical } from "@backshelf/icons";
import type { InstanceUsersPage } from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";
import { Button } from "@workspace/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@workspace/ui/components/dialog";
import { useFormat } from "@workspace/ui/components/format-provider";
import { IconButton } from "@workspace/ui/components/icon-button";
import { Input } from "@workspace/ui/components/input";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@workspace/ui/components/sheet";
import { StatusChip } from "@workspace/ui/components/status-chip";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@workspace/ui/components/table";
import { useIsMobile } from "@workspace/ui/hooks/use-mobile";
import { cn } from "@workspace/ui/lib/utils";
import { useRouter } from "next/navigation";
import { useReducer, useState, useTransition } from "react";
import { toast } from "sonner";

const LAST_ADMIN_REASON =
  "The instance needs at least one admin who can sign in.";

export function AdminUsersTable({ data }: { data: InstanceUsersPage }) {
  const { rows, rowCount, page, pageSize } = data;
  const router = useRouter();
  const format = useFormat();
  const isMobile = useIsMobile();
  const [pending, startTransition] = useTransition();
  const [busyUserId, setBusyUserId] = useState<string | null>(null);
  const [actionUserId, setActionUserId] = useState<string | null>(null);
  const [resetLink, dispatchResetLink] = useReducer(
    resetLinkDialogReducer,
    null
  );

  const applyPatch = async (
    userId: string,
    patch: Parameters<typeof updateInstanceUser>[1]
  ) => {
    setBusyUserId(userId);
    const result = await updateInstanceUser(userId, patch);
    setBusyUserId(null);
    if (isActionError(result)) {
      toast.error(result.error);
      return;
    }
    startTransition(() => {
      // A patch changes what this page shows (role, disabled), so refresh the
      // server component tree instead of hard-reloading the document.
      router.refresh();
    });
  };

  const handleCreateResetLink = async (userId: string) => {
    setBusyUserId(userId);
    const result = await createResetLink(userId);
    setBusyUserId(null);
    if (isActionError(result)) {
      toast.error(result.error);
      return;
    }
    dispatchResetLink({ type: "shown", userId, url: result.url });
  };

  const actionUser =
    actionUserId == null
      ? null
      : (rows.find((row) => row.id === actionUserId) ?? null);
  const actionUserIsLastAdmin = actionUser
    ? isOnlyEnabledAdmin(actionUser, rows)
    : false;
  const actionUserBusy =
    actionUser != null && (busyUserId === actionUser.id || pending);

  return (
    <>
      {isMobile ? (
        <div
          role="list"
          aria-label="Users"
          data-slot="admin-users-mobile-cards"
          className="divide-y divide-rule border-t border-b border-rule"
        >
          {rows.map((user) => {
            const isLastAdmin = isOnlyEnabledAdmin(user, rows);

            return (
              <div
                key={user.id}
                role="listitem"
                className="flex items-start gap-2 bg-paper py-3"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    <span className="truncate text-body font-medium text-ink">
                      {user.name}
                    </span>
                    <StatusChip flag colour="var(--ink-soft)">
                      {user.instanceRole === "admin" ? "Admin" : "User"}
                    </StatusChip>
                    {user.disabled && (
                      <StatusChip flag colour="var(--danger)">
                        Disabled
                      </StatusChip>
                    )}
                  </div>

                  <p className="truncate text-small text-ink-soft">
                    {user.email}
                  </p>

                  <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-mono text-micro text-ink-soft tabular-nums">
                    <span>
                      {user.lastSeenAt
                        ? `Last seen ${format.relative(user.lastSeenAt)}`
                        : "Never signed in"}
                    </span>
                    <span aria-hidden className="text-ink-faint">
                      ·
                    </span>
                    <span>{format.bytes(user.storageBytes, 1)}</span>
                    <span aria-hidden className="text-ink-faint">
                      ·
                    </span>
                    <span>
                      {user.projectCount}{" "}
                      {user.projectCount === 1 ? "project" : "projects"}
                    </span>
                  </div>

                  {isLastAdmin && (
                    <p className="pt-0.5 text-micro text-ink-soft">
                      {LAST_ADMIN_REASON}
                    </p>
                  )}
                </div>

                <IconButton
                  size="touch"
                  aria-label={`Actions for ${user.name}`}
                  onClick={() => setActionUserId(user.id)}
                >
                  <DotsVertical aria-hidden />
                </IconButton>
              </div>
            );
          })}
        </div>
      ) : (
        <Table variant="entity">
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Email</TableHead>
              <TableHead>Role</TableHead>
              <TableHead>Last seen</TableHead>
              <TableHead className="num">Storage</TableHead>
              <TableHead className="num">Projects</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((user) => {
              const isLastAdmin = isOnlyEnabledAdmin(user, rows);
              const busy = busyUserId === user.id || pending;

              return (
                <TableRow key={user.id}>
                  <TableCell>{user.name}</TableCell>
                  <TableCell>{user.email}</TableCell>
                  <TableCell>
                    {user.instanceRole === "admin" ? "Admin" : "User"}
                  </TableCell>
                  <TableCell>
                    {user.lastSeenAt
                      ? format.relative(user.lastSeenAt)
                      : "Never"}
                  </TableCell>
                  <TableCell className="num tabular-nums">
                    {format.bytes(user.storageBytes, 1)}
                  </TableCell>
                  <TableCell className="num tabular-nums">
                    {user.projectCount}
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-col items-end gap-1">
                      <div className="flex items-center justify-end gap-1">
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={busy || isLastAdmin}
                          onClick={() =>
                            applyPatch(user.id, {
                              instanceRole:
                                user.instanceRole === "admin"
                                  ? "user"
                                  : "admin",
                            })
                          }
                        >
                          {user.instanceRole === "admin"
                            ? "Remove admin"
                            : "Make admin"}
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={busy || isLastAdmin}
                          onClick={() =>
                            applyPatch(user.id, { disabled: !user.disabled })
                          }
                        >
                          {user.disabled ? "Enable" : "Disable"}
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={busy}
                          onClick={() => handleCreateResetLink(user.id)}
                        >
                          Create reset link
                        </Button>
                      </div>
                      {isLastAdmin && (
                        <p className="text-micro text-ink-soft">
                          {LAST_ADMIN_REASON}
                        </p>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}

      <PageLinks page={page} pageSize={pageSize} rowCount={rowCount} />

      <Sheet
        open={actionUser !== null}
        onOpenChange={(open) => !open && setActionUserId(null)}
      >
        <SheetContent
          side="bottom"
          showCloseButton={false}
          className="max-h-[80dvh] gap-0 rounded-t-lg p-0"
        >
          {actionUser && (
            <>
              <SheetHeader className="border-b border-rule px-4 py-3">
                <SheetTitle className="truncate text-small">
                  {actionUser.name}
                </SheetTitle>
                <SheetDescription className="truncate">
                  {actionUser.email}
                </SheetDescription>
              </SheetHeader>
              <div className="overflow-y-auto overscroll-contain py-1">
                <button
                  type="button"
                  disabled={actionUserBusy || actionUserIsLastAdmin}
                  className={cn(
                    SHEET_ROW,
                    (actionUserBusy || actionUserIsLastAdmin) &&
                      "cursor-not-allowed opacity-50"
                  )}
                  onClick={() => {
                    const target = actionUser;
                    setActionUserId(null);
                    void applyPatch(target.id, {
                      instanceRole:
                        target.instanceRole === "admin" ? "user" : "admin",
                    });
                  }}
                >
                  {actionUser.instanceRole === "admin"
                    ? "Remove admin"
                    : "Make admin"}
                </button>
                <button
                  type="button"
                  disabled={actionUserBusy || actionUserIsLastAdmin}
                  className={cn(
                    SHEET_ROW,
                    (actionUserBusy || actionUserIsLastAdmin) &&
                      "cursor-not-allowed opacity-50"
                  )}
                  onClick={() => {
                    const target = actionUser;
                    setActionUserId(null);
                    void applyPatch(target.id, { disabled: !target.disabled });
                  }}
                >
                  {actionUser.disabled ? "Enable" : "Disable"}
                </button>
                {actionUserIsLastAdmin && (
                  <p className="px-4 pb-2 text-micro text-ink-soft">
                    {LAST_ADMIN_REASON}
                  </p>
                )}
                <button
                  type="button"
                  disabled={actionUserBusy}
                  className={cn(
                    SHEET_ROW,
                    actionUserBusy && "cursor-not-allowed opacity-50"
                  )}
                  onClick={() => {
                    const target = actionUser;
                    setActionUserId(null);
                    void handleCreateResetLink(target.id);
                  }}
                >
                  Create reset link
                </button>
              </div>
              <SheetCancelRow />
            </>
          )}
        </SheetContent>
      </Sheet>

      <Dialog
        open={resetLink !== null}
        onOpenChange={(open) => !open && dispatchResetLink({ type: "closed" })}
      >
        <DialogContent className="bg-paper">
          <DialogHeader>
            <DialogTitle>Reset link</DialogTitle>
            <DialogDescription>
              Hand this to the account holder directly. It works once, for the
              next hour, and will not be shown again — closing this dialog is
              the only copy of it.
            </DialogDescription>
          </DialogHeader>
          <div className="flex items-center gap-2">
            <Input readOnly value={resetLink?.url ?? ""} />
            <CopyButton value={resetLink?.url ?? ""} label="Copy reset link" />
          </div>
          <DialogFooter showCloseButton />
        </DialogContent>
      </Dialog>
    </>
  );
}
