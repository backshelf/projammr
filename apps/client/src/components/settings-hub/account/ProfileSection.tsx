"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { authClient } from "@workspace/api/lib/auth-client";
import {
  FieldGroup,
  FieldLegend,
  FieldSet,
} from "@workspace/ui/components/field";
import { FormController } from "@workspace/ui/components/forms/form-controller";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { AvatarUploader } from "./AvatarUploader";
import { FieldDescriptionText, SaveButton } from "./section-parts";
import type { AccountUser } from "./types";

const profileSchema = z.object({
  name: z.string().min(1, "Name is required"),
});

export function ProfileSection({ user }: { user: AccountUser }) {
  const router = useRouter();

  const form = useForm<z.infer<typeof profileSchema>>({
    resolver: zodResolver(profileSchema),
    defaultValues: {
      name: user.name,
    },
  });

  const onSubmit = async (values: z.infer<typeof profileSchema>) => {
    const { data, error } = await authClient.updateUser({
      name: values.name,
    });

    if (data) {
      toast.success("Profile updated");
      router.refresh();
    }

    if (error) {
      toast.error(error.message ?? "Failed to update profile");
    }
  };

  return (
    <form
      onSubmit={form.handleSubmit(onSubmit)}
      id="profile-form"
      className="flex flex-col gap-4"
    >
      <FieldSet>
        <FieldLegend>Name and photo</FieldLegend>
        <FieldDescriptionText>
          What everyone in your projects sees beside your comments and changes.
        </FieldDescriptionText>
        <div className="flex flex-col gap-6 sm:flex-row">
          <AvatarUploader currentImage={user.image} />
          <div className="flex-1">
            <FieldGroup>
              <FormController
                control={form.control}
                name="name"
                label="Name"
                autoComplete="name"
                placeholder="Jane Doe"
              />
            </FieldGroup>
          </div>
        </div>
      </FieldSet>
      <SaveButton form="profile-form" disabled={form.formState.isSubmitting} />
    </form>
  );
}
