"use client";

import { createResetLink, updateInstanceUser } from "@/actions/admin";
import {
  isOnlyEnabledAdmin,
  resetLinkDialogReducer,
} from "@/components/admin/admin-users-logic";
import CopyButton from "@/components/CopyButton";
import { SHEET_ROW, SheetCancelRow } from "@/components/dock/BottomSheet";
import { toastActionResult } from "@/lib/action-toast";
import { useFeedbackPolicy } from "@/lib/policies/provider";
import type { TableActionResult } from "@/components/tables/generic-table-types";
import { PageLinks } from "@/components/tables/PageLinks";
import { DotsVertical } from "@backshelf/icons";
import type { InstanceUser, InstanceUsersPage } from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@workspace/ui/components/alert-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@workspace/ui/components/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@workspace/ui/components/dropdown-menu";
import { useFormat } from "@workspace/ui/components/format-provider";
import { IconButton } from "@workspace/ui/components/icon-button";
import { Input } from "@workspace/ui/components/input";
import { NativeSelect } from "@workspace/ui/components/native-select";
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
import { useHydrated } from "@workspace/ui/hooks/use-hydrated";
import { useIsMobile } from "@workspace/ui/hooks/use-mobile";
import { cn } from "@workspace/ui/lib/utils";
import { useMemo, useReducer, useRef, useState } from "react";
import { toast } from "sonner";

const LAST_ADMIN_REASON =
  "The instance needs at least one admin who can sign in.";

type UserPatch = Parameters<typeof updateInstanceUser>[1];

/** What can be done to an account, in the order the row's menu and the phone's sheet both list it. */
type UserAction = {
  id: string;
  label: string;
  disabled: boolean;
  run: () => void;
};

type UserSort = "default" | "name" | "lastSeen" | "storage" | "projects";

function seenMs(value: string | null): number {
  if (!value) return -1;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? -1 : ms;
}

export function AdminUsersTable({ data }: { data: InstanceUsersPage }) {
  const { rows, rowCount, page, pageSize } = data;
  const format = useFormat();
  const hydrated = useHydrated();
  const isMobile = useIsMobile();
  const showDesktop = !hydrated || !isMobile;
  const showMobile = !hydrated || isMobile;
  const [busyUserId, setBusyUserId] = useState<string | null>(null);
  const [actionUserId, setActionUserId] = useState<string | null>(null);
  /** What the phone's sheet was asked to do, run once it has gone. */
  const chosenRef = useRef<(() => void) | null>(null);
  /** The account Make admin is asking about; kept while the dialog closes. */
  const [promoting, setPromoting] = useState<{
    user: InstanceUser;
    open: boolean;
  } | null>(null);
  const undoWindowMs = useFeedbackPolicy().undoWindowMs;
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<UserSort>("default");
  const [resetLink, dispatchResetLink] = useReducer(
    resetLinkDialogReducer,
    null
  );

  const visibleRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = q
      ? rows.filter(
          (user) =>
            user.name.toLowerCase().includes(q) ||
            user.email.toLowerCase().includes(q)
        )
      : [...rows];

    if (sort === "name") {
      filtered.sort((a, b) => a.name.localeCompare(b.name));
    } else if (sort === "lastSeen") {
      filtered.sort(
        (a, b) =>
          seenMs(b.lastSeenAt) - seenMs(a.lastSeenAt) ||
          a.name.localeCompare(b.name)
      );
    } else if (sort === "storage") {
      filtered.sort(
        (a, b) =>
          b.storageBytes - a.storageBytes || a.name.localeCompare(b.name)
      );
    } else if (sort === "projects") {
      filtered.sort(
        (a, b) =>
          b.projectCount - a.projectCount || a.name.localeCompare(b.name)
      );
    }
    return filtered;
  }, [rows, query, sort]);

  const change = async (
    userId: string,
    patch: UserPatch,
    done: string,
    undo?: { patch: UserPatch; done: string }
  ): Promise<TableActionResult> => {
    setBusyUserId(userId);
    try {
      const result = await updateInstanceUser(userId, patch);
      if (isActionError(result)) return { ok: false, message: result.error };
      return {
        ok: true,
        message: done,
        undo: undo && (() => change(userId, undo.patch, undo.done)),
      };
    } catch {
      return { ok: false, message: "Couldn't update user" };
    } finally {
      setBusyUserId(null);
    }
  };

  const setRole = async (user: InstanceUser, role: "admin" | "user") => {
    const made = `${user.name} is an admin`;
    const removed = `${user.name} is no longer an admin`;
    toastActionResult(
      role === "admin"
        ? await change(user.id, { instanceRole: "admin" }, made, {
            patch: { instanceRole: "user" },
            done: removed,
          })
        : await change(user.id, { instanceRole: "user" }, removed, {
            patch: { instanceRole: "admin" },
            done: made,
          }),
      undoWindowMs
    );
  };

  const setDisabled = async (user: InstanceUser, disabled: boolean) => {
    const off = `Disabled ${user.name}`;
    const on = `Enabled ${user.name}`;
    toastActionResult(
      await change(user.id, { disabled }, disabled ? off : on, {
        patch: { disabled: !disabled },
        done: disabled ? on : off,
      }),
      undoWindowMs
    );
  };

  const handleCreateResetLink = async (userId: string) => {
    setBusyUserId(userId);
    try {
      const result = await createResetLink(userId);
      if (isActionError(result)) {
        toast.error(result.error);
        return;
      }
      dispatchResetLink({ type: "shown", userId, url: result.url });
    } catch {
      toast.error("Couldn't create reset link");
    } finally {
      setBusyUserId(null);
    }
  };

  const actionsFor = (user: InstanceUser): UserAction[] => {
    const busy = busyUserId === user.id;
    const held = busy || isOnlyEnabledAdmin(user, rows);
    return [
      user.instanceRole === "admin"
        ? {
            id: "demote",
            label: "Remove admin",
            disabled: held,
            run: () => void setRole(user, "user"),
          }
        : {
            id: "promote",
            label: "Make admin",
            disabled: held,
            run: () => setPromoting({ user, open: true }),
          },
      {
        id: "disable",
        label: user.disabled ? "Enable" : "Disable",
        disabled: held,
        run: () => void setDisabled(user, !user.disabled),
      },
      {
        id: "reset-link",
        label: "Create reset link",
        disabled: busy,
        run: () => void handleCreateResetLink(user.id),
      },
    ];
  };

  const actionUser =
    actionUserId == null
      ? null
      : (rows.find((row) => row.id === actionUserId) ?? null);

  return (
    <>
      {rows.length > 1 && (
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <Input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search users…"
            aria-label="Search users"
            className="h-8 max-w-xs flex-1 text-small coarse:min-h-11 coarse:text-lead"
          />
          <NativeSelect
            value={sort}
            onChange={(event) => setSort(event.target.value as UserSort)}
            aria-label="Sort users"
          >
            <option value="default">Default</option>
            <option value="name">Name</option>
            <option value="lastSeen">Last seen</option>
            <option value="storage">Storage</option>
            <option value="projects">Projects</option>
          </NativeSelect>
        </div>
      )}
      {visibleRows.length === 0 ? (
        <p className="border-t border-rule py-4 text-small text-ink-soft">
          No users match.
        </p>
      ) : (
        <>
          {showMobile && (
            <div
              role="list"
              aria-label="Users"
              data-slot="admin-users-mobile-cards"
              className="divide-y divide-rule border-t border-b border-rule md:hidden"
            >
              {visibleRows.map((user) => {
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
          )}
          {showDesktop && (
            <div className="hidden md:block">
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
                  {visibleRows.map((user) => {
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
                        <TableCell className="text-right">
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <IconButton
                                aria-label={`Actions for ${user.name}`}
                                disabled={busyUserId === user.id}
                              >
                                <DotsVertical aria-hidden />
                              </IconButton>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent
                              align="end"
                              className="max-w-64"
                            >
                              {actionsFor(user).map((action) => (
                                <DropdownMenuItem
                                  key={action.id}
                                  disabled={action.disabled}
                                  onClick={action.run}
                                >
                                  {action.label}
                                </DropdownMenuItem>
                              ))}
                              {isOnlyEnabledAdmin(user, rows) && (
                                <p className="border-t border-rule px-2 pt-2 pb-1 text-micro text-ink-soft">
                                  {LAST_ADMIN_REASON}
                                </p>
                              )}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </>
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
          onClosed={() => {
            const run = chosenRef.current;
            chosenRef.current = null;
            run?.();
          }}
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
                {actionsFor(actionUser).map((action) => (
                  <button
                    key={action.id}
                    type="button"
                    disabled={action.disabled}
                    className={cn(
                      SHEET_ROW,
                      action.disabled && "cursor-not-allowed opacity-50"
                    )}
                    onClick={() => {
                      chosenRef.current = action.run;
                      setActionUserId(null);
                    }}
                  >
                    {action.label}
                  </button>
                ))}
                {isOnlyEnabledAdmin(actionUser, rows) && (
                  <p className="px-4 pt-1 pb-2 text-micro text-ink-soft">
                    {LAST_ADMIN_REASON}
                  </p>
                )}
              </div>
              <SheetCancelRow />
            </>
          )}
        </SheetContent>
      </Sheet>

      <AlertDialog
        open={promoting?.open ?? false}
        onOpenChange={(open) =>
          !open && setPromoting((asked) => asked && { ...asked, open })
        }
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Make {promoting?.user.name} an admin?
            </AlertDialogTitle>
            <AlertDialogDescription>
              An admin can change every instance setting, and add, disable or
              reset anyone’s account, yours included.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => promoting && void setRole(promoting.user, "admin")}
            >
              Make admin
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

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
