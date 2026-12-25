"use client";

import { fieldKind } from "@/fields";
import { customFieldKey, kindForField } from "@/fields/custom-field";
import type { FieldConfig, FieldKind, FieldValue } from "@/fields/types";
import type { CustomField } from "@workspace/api/api";
import { cn } from "@workspace/ui/lib/utils";
import { type FormEvent, useId, useState } from "react";

/** A field "Set field…" offers: the key it is written under, and its kind. */
export type BulkField = {
  key: string;
  name: string;
  config: ReturnType<typeof kindForField>;
};

export const bulkFieldOf = (field: CustomField): BulkField => ({
  key: customFieldKey(field),
  name: field.name,
  config: kindForField(field),
});

type UseBulkSetFieldFormOptions = {
  fields: readonly BulkField[];
  onApply: (key: string, value: FieldValue) => void | Promise<void>;
  onBeforeApply?: () => void;
  onAfterApply?: (reset: () => void) => void;
};

/**
 * Shared state, field-kind resolution, validation, and submission handling for
 * the desktop `SetFieldPopover` and phone `MobileSetFieldSection`.
 */
export function useBulkSetFieldForm({
  fields,
  onApply,
  onBeforeApply,
  onAfterApply,
}: UseBulkSetFieldFormOptions) {
  const [fieldKey, setFieldKey] = useState(() => fields[0]?.key ?? "");
  const [raw, setRaw] = useState("");
  const [error, setError] = useState<string | null>(null);
  const id = useId();

  const field = fields.find((f) => f.key === fieldKey) ?? fields[0];
  const config = field?.config;
  const kind = config && fieldKind(config.type);
  const DraftInput = kind?.DraftInput;

  const reset = () => {
    setRaw("");
    setError(null);
  };

  const selectField = (nextFieldKey: string) => {
    setFieldKey(nextFieldKey);
    setRaw("");
    setError(null);
  };

  const setValue = (next: string) => {
    setRaw(next);
    setError(null);
  };

  const apply = async (event: FormEvent) => {
    event.preventDefault();
    if (!field || !config || !kind) return;
    const parsed = kind.parse(raw, config);
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    onBeforeApply?.();
    await onApply(field.key, parsed.value);
    onAfterApply?.(reset);
  };

  return {
    id,
    field,
    config,
    kind,
    DraftInput,
    raw,
    error,
    selectField,
    setValue,
    reset,
    apply,
  };
}

/**
 * Renders a field kind's `DraftInput` sized for a bulk form container, keyed
 * on `field.key` so switching fields or falling back to `fields[0]` remounts it.
 */
export function BulkSetFieldDraftInput({
  id,
  field,
  config,
  kind,
  raw,
  error,
  onChange,
}: {
  id: string;
  field: BulkField;
  config: FieldConfig;
  kind: FieldKind;
  raw: string;
  error: string | null;
  onChange: (next: string) => void;
}) {
  const DraftInput = kind.DraftInput;
  return (
    /* A kind's input sizes itself for a table cell; here a text input or a
       picker takes the container's width, a box stays one. */
    <div className={kind.entry === "toggle" ? undefined : "*:w-full"}>
      <DraftInput
        key={field.key}
        id={`${id}-value`}
        raw={raw}
        config={config}
        onChange={onChange}
        invalid={error !== null}
        aria-describedby={`${id}-note`}
        aria-labelledby={`${id}-value-label`}
      />
    </div>
  );
}

/** Validation alert or kind-specific helper note beneath a bulk field input. */
export function BulkSetFieldNote({
  id,
  kind,
  error,
}: {
  id: string;
  kind: Pick<FieldKind, "entry">;
  error: string | null;
}) {
  return (
    <p
      id={`${id}-note`}
      role={error ? "alert" : undefined}
      className={cn(
        "text-micro text-pretty",
        error ? "text-danger" : "text-ink-soft"
      )}
    >
      {error ??
        (kind.entry === "toggle"
          ? "Ticked or not, every row takes this state."
          : "Leave it empty to clear the field.")}
    </p>
  );
}
