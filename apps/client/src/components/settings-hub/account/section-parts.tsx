import { Button } from "@workspace/ui/components/button";
import type { ReactNode } from "react";

/** The line under an Account section's heading. */
export function FieldDescriptionText({ children }: { children: ReactNode }) {
  return <p className="-mt-1 text-body text-ink-soft">{children}</p>;
}

/** A section's own Save, tied to its form by id. */
export function SaveButton({
  form,
  disabled,
}: {
  form: string;
  disabled?: boolean;
}) {
  return (
    <div className="flex justify-end">
      <Button type="submit" size="sm" form={form} disabled={disabled}>
        Save
      </Button>
    </div>
  );
}
