"use client";
import { zodResolver } from "@hookform/resolvers/zod";
import { authClient } from "@workspace/api/lib/auth-client";
import { Button } from "@workspace/ui/components/button";
import {
  Field,
  FieldError,
  FieldGroup,
  FieldSet,
} from "@workspace/ui/components/field";
import { FormController } from "@workspace/ui/components/forms/form-controller";
import { Input } from "@workspace/ui/components/input";
import { Spinner } from "@workspace/ui/components/spinner";
import { AuthSubmitResult, AuthSuccess } from "@workspace/ui/lib/auth-forms";
import { cn } from "@workspace/ui/lib/utils";
import { useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { z } from "zod";

export const guestSchema = z.object({
  displayName: z
    .string("Enter a display name")
    .trim()
    .min(1, "Enter a display name"),
});

type GuestAuthClient = typeof authClient;

const FALLBACK_ERROR = "Could not save your name. Please try again.";

const signInGuest = async (
  client: GuestAuthClient,
  values: z.infer<typeof guestSchema>
): Promise<AuthSubmitResult> => {
  const { data, error } = await client.signIn.anonymous({});
  if (!data) {
    return { error: error?.message ?? FALLBACK_ERROR };
  }
  const updated = await client.updateUser({ name: values.displayName.trim() });
  if (updated?.error) {
    return {
      error: updated.error.message ?? FALLBACK_ERROR,
    };
  }
  return { token: data.token ?? null };
};

export type GuestFormProps = {
  onSuccess?: (data: AuthSuccess) => void;
  authClient?: GuestAuthClient;
  layout?: "stacked" | "inline";
  className?: string;
};

export const GuestForm = ({
  onSuccess,
  authClient: client = authClient,
  layout = "stacked",
  className,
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
        err instanceof Error && err.message ? err.message : FALLBACK_ERROR
      );
      return;
    }

    if ("error" in result) {
      setFormError(result.error);
      return;
    }

    onSuccess?.({ token: result.token, email: "", password: "" });
  };

  const isSubmitting = form.formState.isSubmitting;

  if (layout === "inline") {
    return (
      <form
        onSubmit={form.handleSubmit(onSubmit)}
        id={"guest-form"}
        className={cn("flex flex-col gap-2", className)}
      >
        <Controller
          name={"displayName"}
          control={form.control}
          render={({ field, fieldState }) => (
            <>
              <div
                className={
                  "flex flex-row items-center gap-2.5 phone:flex-col phone:items-stretch"
                }
              >
                <label htmlFor={"displayName"} className={"sr-only"}>
                  Your name
                </label>
                <Input
                  {...field}
                  id={"displayName"}
                  type={"text"}
                  placeholder={"Jane Doe"}
                  aria-invalid={fieldState.invalid}
                  className={"h-9 flex-1 bg-transparent px-3"}
                />
                <Button
                  type={"submit"}
                  variant={"default"}
                  disabled={isSubmitting}
                  className={"h-9 px-4"}
                >
                  {isSubmitting && <Spinner aria-hidden />}
                  {isSubmitting ? "Starting…" : "Start commenting"}
                </Button>
              </div>
              {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
            </>
          )}
        />
        {formError && <FieldError>{formError}</FieldError>}
      </form>
    );
  }

  return (
    <form
      onSubmit={form.handleSubmit(onSubmit)}
      id={"guest-form"}
      className={className}
    >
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
              {isSubmitting ? "Starting…" : "Start commenting"}
            </Button>
          </Field>
        </FieldGroup>
      </FieldSet>
    </form>
  );
};
