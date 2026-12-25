"use client";

import {
  createInvite,
  removeMember,
  revokeInvite,
  transferOwnership,
  updateMemberRole,
} from "@/actions/members";
import { useCopyText } from "@/components/copy-text/CopyTextProvider";
import { LinkReachNote } from "@/components/sharing/LinkReachNote";
import { ReadErrorState } from "@/components/feedback/ReadErrorState";
import { RoleSelect } from "@/components/settings/RoleSelect";
import { LeaveProjectDialog } from "@/components/project/LeaveProjectDialog";
import { copyText as writeClipboardText } from "@/lib/copy-text";
import {
  Row,
  RowMain,
  RowMeta,
  RowTitle,
  Rows,
} from "@workspace/ui/components/layout/rows";
import { SectionHead } from "@workspace/ui/components/layout/section-head";
import { useSetting } from "@/lib/settings/provider";
import { useDeleteGate } from "@/hooks/use-delete-gate";
import { useProjectRole } from "@/hooks/use-project-role";
import { useFormat } from "@workspace/ui/components/format-provider";
import { zodResolver } from "@hookform/resolvers/zod";
import { Copy as CopyIcon, DotsHorizontal } from "@backshelf/icons";
import type {
  AssignableRole,
  ProjectInvite,
  ProjectMember,
} from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "@workspace/ui/components/avatar";
import { Button } from "@workspace/ui/components/button";
import { ConfirmDeleteDialog } from "@workspace/ui/components/confirm-delete-dialog";
import { Field, FieldError } from "@workspace/ui/components/field";
import { Input } from "@workspace/ui/components/input";
import { pluralizeCount } from "@workspace/session-diff/format";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@workspace/ui/components/dropdown-menu";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";

/** Ownership moves only by transfer, so it is never offered as a role here. */
const ASSIGNABLE_ROLES: AssignableRole[] = ["admin", "editor", "viewer"];

const inviteSchema = z.object({
  email: z.email("Enter a valid email address"),
  role: z.enum(["admin", "editor", "viewer"]),
});

type InviteFormData = z.infer<typeof inviteSchema>;

type RecentInvite = {
  email: string;
  token: string;
  copied: boolean;
  /** They already had an open invite, whose link this still is. */
  renewed: boolean;
};

/** Why an invite in the list can no longer be accepted, or null while it can. */
const deadInvite = (invite: ProjectInvite): "declined" | "expired" | null =>
  invite.declinedAt !== null
    ? "declined"
    : new Date(invite.expiresAt).getTime() <= Date.now()
      ? "expired"
      : null;

export default function SettingsMembers({
  projectId,
  projectName,
  currentUserId,
  members,
  membersError = null,
  invites,
  invitesError = null,
  emailEnabled = false,
}: {
  projectId: number;
  projectName: string;
  currentUserId: string;
  members: ProjectMember[];
  membersError?: string | null;
  invites: ProjectInvite[];
  invitesError?: string | null;
  emailEnabled?: boolean;
}) {
  const copyText = useCopyText();
  const projectRole = useProjectRole();
  const format = useFormat();
  const canManage = projectRole?.can("admin") ?? false;
  const isOwner = projectRole?.role === "owner";
  const whoMayInvite = useSetting("project-sharing.whoMayInvite");
  const inviteRole = useSetting("project-sharing.inviteRole");
  const inviteDays = useSetting("project-sharing.inviteDays");
  const canInvite = projectRole?.can(whoMayInvite) ?? false;
  // Ownership moves only by transfer, which makes the old owner an admin.
  const isOnlyOwner =
    isOwner && members.filter(({ role }) => role === "owner").length <= 1;
  // An invite grants at most the inviter's own role.
  const invitableRoles = ASSIGNABLE_ROLES.filter(
    (role) => projectRole?.can(role) ?? false
  );

  const [pendingUserId, setPendingUserId] = useState<string | null>(null);
  const [busyInviteId, setBusyInviteId] = useState<number | null>(null);
  const [transferTarget, setTransferTarget] = useState<ProjectMember | null>(
    null
  );
  const [leaving, setLeaving] = useState(false);
  const [recentInvite, setRecentInvite] = useState<RecentInvite | null>(null);

  const form = useForm<InviteFormData>({
    resolver: zodResolver(inviteSchema),
    defaultValues: {
      email: "",
      role: invitableRoles.includes(inviteRole)
        ? inviteRole
        : (invitableRoles[0] ?? "viewer"),
    },
  });

  const handleRoleChange = async (userId: string, role: AssignableRole) => {
    setPendingUserId(userId);
    try {
      const result = await updateMemberRole(projectId, userId, role);
      if (isActionError(result)) {
        toast.error(result.error);
        return;
      }
      toast.success("Role updated");
    } catch {
      toast.error("Couldn't update member role");
    } finally {
      setPendingUserId(null);
    }
  };

  const handleRemove = async (userId: string) => {
    setPendingUserId(userId);
    try {
      const result = await removeMember(projectId, userId);
      if (isActionError(result)) {
        toast.error(result.error);
        return;
      }
      toast.success("Member removed");
    } catch {
      toast.error("Couldn't remove member");
    } finally {
      setPendingUserId(null);
    }
  };

  // Holds the member itself, not their id: the removal's refresh drops them
  // from `members` while the confirm is still closing.
  const removal = useDeleteGate<ProjectMember>("member", (member) =>
    handleRemove(member.userId!)
  );
  const removing = removal.pending;

  const handleTransfer = async () => {
    const target = transferTarget;
    if (!target?.userId) return;
    const result = await transferOwnership(projectId, target.userId);
    if (isActionError(result)) {
      toast.error(result.error);
      return;
    }
    toast.success(`${target.user?.name ?? "They"} now own this project`);
    setTransferTarget(null);
  };

  const handleInvite = async (data: InviteFormData) => {
    const result = await createInvite(projectId, data);
    if (isActionError(result)) {
      toast.error(result.error);
      return;
    }

    const invitedEmail = result.email ?? data.email;
    let copied = false;
    if (!emailEnabled && result.token) {
      const url = `${window.location.origin}/invite/${result.token}`;
      try {
        copied = await writeClipboardText(url);
      } catch {
        copied = false;
      }
    }

    setRecentInvite({
      email: invitedEmail,
      token: result.token,
      copied,
      renewed: result.renewed,
    });

    const done = result.renewed
      ? `Renewed the invite for ${invitedEmail}`
      : `Invited ${invitedEmail}`;
    toast.success(copied ? `${done}, link copied` : done);
    form.reset({ email: "", role: data.role });
  };

  const handleRevoke = async (inviteId: number) => {
    if (busyInviteId === inviteId) return;
    setBusyInviteId(inviteId);
    const revokedToken = invites.find((item) => item.id === inviteId)?.token;
    try {
      const result = await revokeInvite(inviteId);
      if (isActionError(result)) {
        toast.error(result.error);
        return;
      }
      if (revokedToken && recentInvite?.token === revokedToken) {
        setRecentInvite(null);
      }
      toast.success("Invite revoked");
    } catch {
      toast.error("Couldn't revoke invite");
    } finally {
      setBusyInviteId(null);
    }
  };

  /** Opens an invite again for its full time, on the link it already has. */
  const handleRenew = async (invite: ProjectInvite) => {
    if (busyInviteId === invite.id) return;
    setBusyInviteId(invite.id);
    try {
      const result = await createInvite(projectId, {
        email: invite.email,
        role: invite.role as AssignableRole,
      });
      if (isActionError(result)) {
        toast.error(result.error);
        return;
      }
      await copyInviteLink(result.token);
    } catch {
      toast.error("Couldn't renew invite");
    } finally {
      setBusyInviteId(null);
    }
  };

  const copyInviteLink = async (token: string) => {
    const url = `${window.location.origin}/invite/${token}`;
    const ok = await copyText(url, { success: "Invite link copied" });
    if (ok && recentInvite?.token === token) {
      setRecentInvite((current) =>
        current && current.token === token
          ? { ...current, copied: true }
          : current
      );
    }
  };

  return (
    <div className="flex flex-col gap-11">
      <section>
        <SectionHead count={membersError === null ? members.length : undefined}>
          MEMBERS
        </SectionHead>
        {membersError !== null ? (
          <ReadErrorState
            title="Couldn't load project members from the server."
            detail="Your project roster is safe. Retry when your connection stabilizes."
          />
        ) : (
          <Rows>
            {members.map((member) => {
              const user = member.user;
              const isSelf = member.userId === currentUserId;
              const mayRemove =
                canManage &&
                Boolean(member.userId) &&
                !isSelf &&
                member.role !== "owner";
              const mayMakeOwner =
                isOwner && Boolean(member.userId) && member.role !== "owner";
              return (
                <Row
                  key={member.id}
                  className="phone:flex-wrap phone:gap-x-3 phone:gap-y-2"
                >
                  <Avatar className="size-8 shrink-0">
                    {user?.image && (
                      <AvatarImage src={user.image} alt={user.name} />
                    )}
                    <AvatarFallback>
                      {(user?.name ?? "?").charAt(0).toUpperCase()}
                    </AvatarFallback>
                  </Avatar>
                  <RowMain className="min-w-[min(100%,10rem)]">
                    <RowTitle>
                      {user?.name ?? "Unknown user"}
                      {isSelf && <span className="text-ink-soft"> (you)</span>}
                    </RowTitle>
                    {user?.email && <RowMeta>{user.email}</RowMeta>}
                    {isSelf && isOnlyOwner && (
                      <p className="mt-0.5 text-small text-pretty text-ink-soft">
                        {members.length > 1
                          ? "You own this project. To leave it, make someone else the owner first."
                          : "You own this project and nobody else is in it. To be rid of it, archive or delete it under Danger zone."}
                      </p>
                    )}
                  </RowMain>
                  <div className="flex shrink-0 items-center gap-1.5 phone:ml-auto coarse:gap-2">
                    {canManage && member.userId && member.role !== "owner" ? (
                      <RoleSelect
                        value={member.role}
                        roles={ASSIGNABLE_ROLES}
                        onChange={(role) =>
                          handleRoleChange(member.userId!, role)
                        }
                        disabled={pendingUserId === member.userId}
                        className="w-28 phone:min-h-11"
                        size="sm"
                        aria-label={`Role for ${user?.name ?? "member"}`}
                      />
                    ) : (
                      <span className="font-sub text-micro tracking-[0.1em] text-ink-soft uppercase">
                        {member.role}
                      </span>
                    )}
                    {isSelf && !isOnlyOwner && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setLeaving(true)}
                        className="shrink-0 text-ink-soft hover:text-danger phone:min-h-11"
                      >
                        Leave
                      </Button>
                    )}
                    {(mayRemove || mayMakeOwner) && (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            disabled={pendingUserId === member.userId}
                            aria-label={`Actions for ${user?.name ?? "member"}`}
                            className="shrink-0 text-ink-soft hover:text-ink coarse:size-11 coarse:after:inset-0"
                          >
                            <DotsHorizontal size={14} />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          {mayMakeOwner && (
                            <DropdownMenuItem
                              onSelect={() => setTransferTarget(member)}
                            >
                              Make owner
                            </DropdownMenuItem>
                          )}
                          {mayMakeOwner && mayRemove && (
                            <DropdownMenuSeparator />
                          )}
                          {mayRemove && (
                            <DropdownMenuItem
                              variant="destructive"
                              onSelect={() => removal.request(member)}
                            >
                              Remove from project
                            </DropdownMenuItem>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                  </div>
                </Row>
              );
            })}
          </Rows>
        )}
      </section>

      {canInvite && (
        <section>
          <SectionHead>
            {emailEnabled ? "INVITE BY EMAIL" : "INVITE SOMEONE"}
          </SectionHead>
          <form
            onSubmit={form.handleSubmit(handleInvite)}
            className="flex items-start gap-2 phone:flex-col phone:items-stretch"
          >
            <Field className="flex-1">
              <Input
                type="email"
                placeholder="collaborator@example.com"
                aria-label="Email address"
                {...form.register("email")}
              />
              {form.formState.errors.email && (
                <FieldError>{form.formState.errors.email.message}</FieldError>
              )}
            </Field>
            <RoleSelect
              value={form.watch("role")}
              roles={invitableRoles}
              onChange={(role) => form.setValue("role", role)}
              className="w-28 phone:min-h-11 phone:w-full"
              aria-label="Invite role"
            />
            <Button
              type="submit"
              disabled={form.formState.isSubmitting}
              className="phone:min-h-11 phone:w-full"
            >
              {emailEnabled ? "Invite" : "Create invite link"}
            </Button>
          </form>
          <p className="mt-2 text-small text-ink-soft">
            {!emailEnabled &&
              "Email is off here, so you'll send the link yourself. "}
            Expires in {pluralizeCount(inviteDays, "day")}
          </p>
          <LinkReachNote className="mt-1" />
          {recentInvite && (
            <div
              role="status"
              className="mt-3 flex items-center justify-between gap-3 rounded-md border border-rule bg-paper-sunk/60 px-3 py-2.5 phone:flex-col phone:items-stretch"
            >
              <div className="min-w-0 text-small text-ink-soft">
                <p className="truncate font-mono text-ink">
                  {recentInvite.email}
                </p>
                <p>
                  {recentInvite.renewed &&
                    "They already had an invite. The link is the same as before, and any copy of it you sent still works. "}
                  {emailEnabled
                    ? "Invite email sent. You can also share the link directly."
                    : recentInvite.copied
                      ? "Invite link copied. Send it to them yourself."
                      : "Copy the invite link and send it to them yourself."}
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void copyInviteLink(recentInvite.token)}
                className="shrink-0 phone:min-h-11 phone:w-full"
              >
                <CopyIcon size={14} />
                Copy link
              </Button>
            </div>
          )}
        </section>
      )}

      {(canManage || canInvite) && (
        <section>
          <SectionHead
            count={
              invitesError === null ? invites.length || undefined : undefined
            }
          >
            PENDING INVITES
          </SectionHead>
          {invitesError !== null ? (
            <ReadErrorState
              title="Couldn't load pending invites from the server."
              detail="Your pending invites are safe. Retry when your connection stabilizes."
            />
          ) : invites.length === 0 ? (
            <p className="text-small text-ink-soft italic">
              No pending invites.
            </p>
          ) : (
            <Rows>
              {invites.map((invite) => {
                const dead = deadInvite(invite);
                return (
                  <Row
                    key={invite.id}
                    className="phone:flex-wrap phone:gap-y-2"
                  >
                    <RowMain className="phone:basis-full">
                      <RowTitle>{invite.email}</RowTitle>
                      <RowMeta>
                        {invite.role} · invited by{" "}
                        {invite.invitedByName ?? "someone"} ·{" "}
                        {dead === "declined" ? (
                          <span className="text-warn">Declined</span>
                        ) : dead === "expired" ? (
                          <span className="text-warn">
                            Expired {format.date(invite.expiresAt)}
                          </span>
                        ) : (
                          `expires ${format.date(invite.expiresAt)}`
                        )}
                      </RowMeta>
                    </RowMain>
                    <div className="flex shrink-0 items-center gap-2 phone:w-full phone:justify-end">
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={busyInviteId === invite.id}
                        onClick={() =>
                          dead && canInvite
                            ? void handleRenew(invite)
                            : void copyInviteLink(invite.token)
                        }
                        className="shrink-0 text-ink-soft phone:min-h-11"
                      >
                        <CopyIcon size={14} />
                        {dead && canInvite
                          ? "Renew and copy link"
                          : "Copy link"}
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={busyInviteId === invite.id}
                        onClick={() => handleRevoke(invite.id)}
                        aria-label={`Revoke invite for ${invite.email}`}
                        className="shrink-0 text-ink-soft hover:text-danger phone:min-h-11"
                      >
                        Revoke
                      </Button>
                    </div>
                  </Row>
                );
              })}
            </Rows>
          )}
        </section>
      )}

      <ConfirmDeleteDialog
        open={transferTarget !== null}
        onOpenChange={(open) => !open && setTransferTarget(null)}
        title={`Make ${transferTarget?.user?.name ?? "this member"} the owner?`}
        description="They take over the project and you become an admin, losing every owner-only action — including transferring it back. Only the new owner can undo this."
        confirmLabel="Transfer ownership"
        onConfirm={handleTransfer}
      />
      <ConfirmDeleteDialog
        {...removal.dialog}
        title={`Remove ${removing?.user?.name ?? "this member"}?`}
        description={`They lose access to ${projectName}. You can invite them again later.`}
        confirmLabel="Remove member"
      />
      <LeaveProjectDialog
        projectId={projectId}
        projectName={projectName}
        open={leaving}
        onOpenChange={setLeaving}
      />
    </div>
  );
}
