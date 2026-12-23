"use client";
import { zodResolver } from "@hookform/resolvers/zod";
import { Check } from "@backshelf/icons";
import { authClient } from "@workspace/api/lib/auth-client";
import { Button } from "@workspace/ui/components/button";
import {
  Field,
  FieldError,
  FieldGroup,
  FieldSet,
} from "@workspace/ui/components/field";
import { FormController } from "@workspace/ui/components/forms/form-controller";
import { Spinner } from "@workspace/ui/components/spinner";
import { AuthSubmitResult, AuthSuccess } from "@workspace/ui/lib/auth-forms";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";

export const guestSchema = z.object({
  displayName: z
    .string("Enter a display name")
    .trim()
    .min(1, "Enter a display name"),
});

type GuestAuthClient = typeof authClient;

const signInGuest = async (
  client: GuestAuthClient,
  values: z.infer<typeof guestSchema>
): Promise<AuthSubmitResult> => {
  const { data, error } = await client.signIn.anonymous({});
  if (!data) {
    return { error: error?.message ?? "Could not sign in. Please try again." };
  }
  const updated = await client.updateUser({ name: values.displayName.trim() });
  if (updated?.error) {
    return {
      error:
        updated.error.message ??
        "Could not save your display name. Please try again.",
    };
  }
  return { token: data.token ?? null };
};

export type GuestFormProps = {
  onSuccess?: (data: AuthSuccess) => void;
  authClient?: GuestAuthClient;
};

export const GuestForm = ({
  onSuccess,
  authClient: client = authClient,
}: GuestFormProps = {}) => {
  const [formError, setFormError] = useState<string | null>(null);

  const form = useForm<z.infer<typeof guestSchema>>({
    resolver: zodResolver(guestSchema),
    defaultValues: {
      displayName: "",
    },
  });

  const onSubmit = async (data: z.infer<typeof guestSchema>) => {
    setFormError(null);

    let result: AuthSubmitResult;
    try {
      result = await signInGuest(client, data);
    } catch (err) {
      setFormError(
        err instanceof Error && err.message
          ? err.message
          : "Could not sign in. Please try again."
      );
      return;
    }

    if ("error" in result) {
      setFormError(result.error);
      return;
    }

    toast("Signed in", { icon: <Check /> });
    onSuccess?.({ token: result.token, email: "", password: "" });
  };

  const isSubmitting = form.formState.isSubmitting;

  return (
    <form onSubmit={form.handleSubmit(onSubmit)} id={"guest-form"}>
      <FieldSet>
        <FieldGroup>
          <FormController
            control={form.control}
            name={"displayName"}
            type={"input"}
            inputType={"text"}
            autoComplete={"name"}
            placeholder={"Jane Doe"}
            label={"Your name"}
          />
          {formError && (
            <Field>
              <FieldError>{formError}</FieldError>
            </Field>
          )}
          <Field>
            <Button type={"submit"} variant={"default"} disabled={isSubmitting}>
              {isSubmitting && <Spinner aria-hidden />}
              {isSubmitting ? "Signing in…" : "Continue as guest"}
            </Button>
          </Field>
        </FieldGroup>
      </FieldSet>
    </form>
  );
};
