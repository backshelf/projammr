"use client";

import type { FieldValue } from "@/fields/types";
import type { CustomField } from "@workspace/api/api";
import { Button } from "@workspace/ui/components/button";
import { Label } from "@workspace/ui/components/label";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@workspace/ui/components/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@workspace/ui/components/select";
import { useState } from "react";

import {
  BulkSetFieldDraftInput,
  BulkSetFieldNote,
  useBulkSetFieldForm,
} from "./use-bulk-set-field-form";

/**
 * The bulk bar's "Set field…": pick one of the project's custom fields, type a
 * value with the input its kind takes, and apply it to every selected row at
 * once. A value the kind does not read says why under the input and applies
 * nothing; an empty one clears the field on every row.
 */
export function SetFieldPopover({
  fields,
  disabled,
  onApply,
}: {
  fields: readonly CustomField[];
  disabled?: boolean;
  onApply: (key: string, value: FieldValue) => void | Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const {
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
  } = useBulkSetFieldForm({
    fields,
    onApply,
    onBeforeApply: () => setOpen(false),
  });

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        reset();
      }}
    >
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" disabled={disabled}>
          Set field…
        </Button>
      </PopoverTrigger>
      <PopoverContent align="center" side="top" className="w-72 p-3">
        <form aria-label="Set a field" onSubmit={apply} className="grid gap-3">
          <div className="grid gap-1">
            <Label
              id={`${id}-field-label`}
              className="text-micro text-ink-soft"
            >
              Field
            </Label>
            <Select
              value={field ? String(field.id) : ""}
              items={fields.map((f) => ({
                value: String(f.id),
                label: f.name,
              }))}
              onValueChange={(next) => selectField(String(next))}
            >
              <SelectTrigger
                className="h-7 w-full md:text-small"
                aria-labelledby={`${id}-field-label`}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {fields.map((f) => (
                  <SelectItem key={f.id} value={String(f.id)}>
                    {f.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {DraftInput && config && kind && field && (
            <div className="grid gap-1">
              <Label
                id={`${id}-value-label`}
                htmlFor={`${id}-value`}
                className="text-micro text-ink-soft"
              >
                Value
              </Label>
              <BulkSetFieldDraftInput
                id={id}
                field={field}
                config={config}
                kind={kind}
                raw={raw}
                error={error}
                onChange={setValue}
              />
              <BulkSetFieldNote id={id} kind={kind} error={error} />
            </div>
          )}
          <Button type="submit" size="sm" className="justify-self-end">
            Apply to selection
          </Button>
        </form>
      </PopoverContent>
    </Popover>
  );
}
