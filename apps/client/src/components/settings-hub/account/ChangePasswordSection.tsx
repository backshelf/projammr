"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { authClient } from "@workspace/api/lib/auth-client";
import {
  FieldGroup,
  FieldLegend,
  FieldSet,
} from "@workspace/ui/components/field";
import { FormController } from "@workspace/ui/components/forms/form-controller";
import {
  newPasswordSchema,
  type PasswordRule,
} from "@workspace/ui/lib/password-rule";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { FieldDescriptionText, SaveButton } from "./section-parts";

const changePasswordSchemaFor = (rule: PasswordRule) =>
  z.object({
    currentPassword: z.string().min(1, "Current password is required"),
    newPassword: newPasswordSchema(rule, "New password"),
  });

type ChangePasswordValues = z.infer<ReturnType<typeof changePasswordSchemaFor>>;

export function ChangePasswordSection({
  passwordRule,
}: {
  passwordRule: PasswordRule;
}) {
  const router = useRouter();

  const form = useForm<ChangePasswordValues>({
    resolver: zodResolver(changePasswordSchemaFor(passwordRule)),
    defaultValues: {
      currentPassword: "",
      newPassword: "",
    },
  });

  const onSubmit = async (data: ChangePasswordValues) => {
    const { data: result, error } = await authClient.changePassword({
      currentPassword: data.currentPassword,
      newPassword: data.newPassword,
    });

    if (result?.user) {
      toast.success("Password changed");
      form.reset();
      router.refresh();
    }

    if (error) {
      toast.error(error.message ?? "Failed to change password");
    }
  };

  return (
    <form
      onSubmit={form.handleSubmit(onSubmit)}
      id="change-password-form"
      className="flex flex-col gap-4"
    >
      <FieldSet>
        <FieldLegend>Password</FieldLegend>
        <FieldDescriptionText>
          Enter your current password and a new one to update it.
        </FieldDescriptionText>
        <FieldGroup>
          <FormController
            control={form.control}
            name="currentPassword"
            label="Current password"
            type="input"
            inputType="password"
            autoComplete="current-password"
          />
          <FormController
            control={form.control}
            name="newPassword"
            label="New password"
            type="input"
            inputType="password"
            autoComplete="new-password"
            placeholder={`Minimum ${passwordRule.passwordMin} characters`}
          />
        </FieldGroup>
      </FieldSet>
      <SaveButton
        form="change-password-form"
        disabled={form.formState.isSubmitting}
      />
    </form>
  );
}
