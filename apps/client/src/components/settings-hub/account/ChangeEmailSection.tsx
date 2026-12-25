"use client";

import { browserApi } from "@/lib/browser-api";
import { ACCOUNT_HREF } from "@/lib/settings/href";
import { zodResolver } from "@hookform/resolvers/zod";
import type { Me } from "@workspace/api/api";
import {
  isActionError,
  toActionResult,
} from "@workspace/api/lib/action-result";
import { authClient } from "@workspace/api/lib/auth-client";
import { Button } from "@workspace/ui/components/button";
import {
  FieldGroup,
  FieldLegend,
  FieldSet,
} from "@workspace/ui/components/field";
import { FormController } from "@workspace/ui/components/forms/form-controller";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { FieldDescriptionText, SaveButton } from "./section-parts";
import type { AccountUser } from "./types";

/**
 * `currentPassword` stays in the schema either way, so `useForm`'s inferred
 * type does not change shape between the two instances, and is only
 * required — via `superRefine` rather than a second schema — on an instance
 * with no mail transport, where `PATCH /me/email` is the change-email path
 * and needs one. With mail, Better Auth's own `changeEmail` needs no
 * password: the confirmation link at the current address is what proves it.
 */
const changeEmailSchema = (emailEnabled: boolean) =>
  z
    .object({
      newEmail: z.email(),
      currentPassword: z.string().optional(),
    })
    .superRefine((data, ctx) => {
      if (!emailEnabled && !data.currentPassword) {
        ctx.addIssue({
          code: "custom",
          path: ["currentPassword"],
          message: "Current password is required",
        });
      }
    });

/** Asks for another verification mail to the account's own address. */
function VerifyEmail({ email }: { email: string }) {
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");

  const send = async () => {
    setState("sending");
    const { error } = await authClient.sendVerificationEmail({
      email,
      callbackURL: ACCOUNT_HREF,
    });
    if (error) {
      setState("idle");
      toast.error(error.message ?? "Couldn't send the email");
      return;
    }
    setState("sent");
  };

  return state === "sent" ? (
    <p role="status" className="text-small text-ink-soft">
      Sent. Open the link in it to verify this address.
    </p>
  ) : (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="w-fit"
      disabled={state === "sending"}
      onClick={() => void send()}
    >
      Send verification email
    </Button>
  );
}

export function ChangeEmailSection({
  user,
  emailEnabled,
}: {
  user: AccountUser;
  emailEnabled: boolean;
}) {
  const router = useRouter();

  const form = useForm<z.infer<ReturnType<typeof changeEmailSchema>>>({
    resolver: zodResolver(changeEmailSchema(emailEnabled)),
    defaultValues: {
      newEmail: "",
      currentPassword: "",
    },
  });

  const onSubmit = async (
    data: z.infer<ReturnType<typeof changeEmailSchema>>
  ) => {
    if (emailEnabled) {
      const { data: result, error } = await authClient.changeEmail({
        newEmail: data.newEmail,
      });

      if (result?.status) {
        toast.success(
          "Email change requested. Check your new inbox to confirm the change."
        );
        form.reset({ newEmail: "", currentPassword: "" });
        router.refresh();
        return;
      }

      if (error) {
        toast.error(error.message ?? "Failed to change email");
      }
      return;
    }

    const result = await toActionResult<Me>(
      await browserApi.PATCH("/api/me/email", {
        body: {
          newEmail: data.newEmail,
          currentPassword: data.currentPassword ?? "",
        },
      }),
      "Failed to change email"
    );

    if (isActionError(result)) {
      toast.error(result.error);
      return;
    }

    toast.success("Email changed");
    form.reset({ newEmail: "", currentPassword: "" });
    router.refresh();
  };

  return (
    <form
      onSubmit={form.handleSubmit(onSubmit)}
      id="change-email-form"
      className="flex flex-col gap-4"
    >
      <FieldSet>
        <FieldLegend>Email</FieldLegend>
        <FieldDescriptionText>
          Currently {user.email}
          {emailEnabled && !user.emailVerified ? " (unverified)" : ""}.
        </FieldDescriptionText>
        {emailEnabled && !user.emailVerified && (
          <VerifyEmail email={user.email} />
        )}
        <FieldGroup>
          <FormController
            control={form.control}
            name="newEmail"
            label="New email"
            type="input"
            inputType="email"
            autoComplete="email"
            placeholder="jane@example.com"
          />
          {!emailEnabled && (
            <FormController
              control={form.control}
              name="currentPassword"
              label="Current password"
              type="input"
              inputType="password"
              autoComplete="current-password"
            />
          )}
        </FieldGroup>
      </FieldSet>
      <SaveButton
        form="change-email-form"
        disabled={form.formState.isSubmitting}
      />
    </form>
  );
}
