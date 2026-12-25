"use client";

import { AppLink } from "@/components/navigation/AppLink";
import { useDeleteGate } from "@/hooks/use-delete-gate";
import { browserApi } from "@/lib/browser-api";
import { settingsHref } from "@/lib/settings/href";
import { clearImageCache } from "@/lib/sign-out";
import type { DeletionPlan, DeletionPlanProject } from "@workspace/api/api";
import { authClient } from "@workspace/api/lib/auth-client";
import { Button } from "@workspace/ui/components/button";
import { ConfirmDeleteDialog } from "@workspace/ui/components/confirm-delete-dialog";
import {
  Field,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@workspace/ui/components/field";
import { Input } from "@workspace/ui/components/input";
import {
  Row,
  RowMain,
  RowMeta,
  RowTitle,
  Rows,
} from "@workspace/ui/components/layout/rows";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { FieldDescriptionText } from "./section-parts";

function BlockingProjectsList({
  projects,
}: {
  projects: DeletionPlanProject[];
}) {
  return (
    <Rows>
      {projects.map((project) => (
        <Row key={project.id}>
          <RowMain>
            <RowTitle>{project.name}</RowTitle>
            <RowMeta>
              {project.memberCount}{" "}
              {project.memberCount === 1 ? "member" : "members"}
            </RowMeta>
          </RowMain>
          <Button asChild variant="ghost" size="sm" className="shrink-0">
            <AppLink
              href={settingsHref({
                section: "project",
                projectId: project.id,
                group: "members",
              })}
            >
              Members
            </AppLink>
          </Button>
        </Row>
      ))}
    </Rows>
  );
}

export function DeleteAccountSection({
  emailEnabled,
}: {
  emailEnabled: boolean;
}) {
  const [plan, setPlan] = useState<DeletionPlan | null>(null);
  const [planError, setPlanError] = useState<string | null>(null);
  const [planAttempt, setPlanAttempt] = useState(0);
  const [password, setPassword] = useState("");

  useEffect(() => {
    let cancelled = false;
    browserApi
      .GET("/api/me/deletion-plan")
      .then(({ data, error }) => {
        if (cancelled) return;
        if (data) {
          setPlan(data);
          setPlanError(null);
        } else {
          setPlan(null);
          setPlanError(
            (error as { message?: string } | undefined)?.message ??
              "Could not check your project memberships. Try again."
          );
        }
      })
      .catch(() => {
        if (cancelled) return;
        setPlan(null);
        setPlanError("Could not check your project memberships. Try again.");
      });
    return () => {
      cancelled = true;
    };
  }, [planAttempt]);

  const blocked = (plan?.blocking.length ?? 0) > 0;

  const confirmDelete = async () => {
    const { error } = await authClient.deleteUser({
      callbackURL: "/",
      ...(emailEnabled ? {} : { password }),
    });

    if (error) {
      toast.error(error.message ?? "Failed to delete your account");
      return;
    }

    if (emailEnabled) {
      toast.success("Check your email to confirm deleting your account.");
      return;
    }

    toast.success("Your account has been deleted.");
    await clearImageCache();
    window.location.assign("/");
  };
  const deletion = useDeleteGate("account", confirmDelete);

  return (
    <div className="flex flex-col gap-4">
      <FieldSet>
        <FieldLegend>Delete account</FieldLegend>
        <FieldDescriptionText>
          Deletes your account and your notes. Comments and activity in shared
          projects stay, shown as “Deleted user”.
          {plan && plan.deleted.length > 0 && (
            <>
              {" "}
              {plan.deleted.length === 1
                ? "The project only you are in goes too: "
                : `The ${plan.deleted.length} projects only you are in go too: `}
              {plan.deleted.map(({ name }) => name).join(", ")}.
            </>
          )}
        </FieldDescriptionText>

        {planError && (
          <div className="flex items-center justify-between gap-3">
            <p role="alert" className="text-small text-danger">
              {planError}
            </p>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setPlanError(null);
                setPlanAttempt((n) => n + 1);
              }}
            >
              Try again
            </Button>
          </div>
        )}

        {blocked && plan && (
          <div className="flex flex-col gap-2">
            <p className="text-body text-danger">
              You are the sole owner of{" "}
              {plan.blocking.length === 1
                ? "a project someone else is still in"
                : `${plan.blocking.length} projects someone else is still in`}
              . Before you can delete your account, open its members and make
              someone else the owner, or remove everyone else.
            </p>
            <BlockingProjectsList projects={plan.blocking} />
          </div>
        )}

        {!emailEnabled && !blocked && (
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="delete-account-password">
                Current password
              </FieldLabel>
              <Input
                id="delete-account-password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </Field>
          </FieldGroup>
        )}
      </FieldSet>
      <div className="flex justify-end">
        <Button
          type="button"
          variant="destructive"
          size="sm"
          disabled={
            plan === null || blocked || (!emailEnabled && password.length === 0)
          }
          onClick={() => deletion.request()}
        >
          Delete account
        </Button>
      </div>
      <ConfirmDeleteDialog
        {...deletion.dialog}
        title="Delete your account?"
        description={
          emailEnabled
            ? "We'll email you a link to confirm. This cannot be undone."
            : "This cannot be undone."
        }
        confirmLabel="Delete account"
        confirmText="DELETE"
      />
    </div>
  );
}
