"use client";

import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@workspace/ui/components/field";
import { Input } from "@workspace/ui/components/input";
import {
  InputGroup,
  InputGroupInput,
} from "@workspace/ui/components/input-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@workspace/ui/components/select";
import { cn } from "@workspace/ui/lib/utils";
import React, { useId } from "react";
import { Control, Controller, FieldValues, Path } from "react-hook-form";

export type FormControllerType = "title" | "input" | "select";

export interface FormControllerProps<T extends FieldValues> {
  name: Path<T>;
  control: Control<T>;
  label: string;
  description?: React.ReactNode;
  type?: FormControllerType;
  id?: string;
  placeholder?: string;
  inputType?: React.ComponentProps<typeof Input>["type"];
  autoComplete?: React.ComponentProps<"input">["autoComplete"];
  options?: string[];
  className?: string;
  readOnly?: boolean;
  /** A control rendered inside the input's trailing edge (a remove button). */
  trailing?: React.ReactNode;
}

export function FormController<T extends FieldValues>({
  name,
  control,
  label,
  description,
  type = "input",
  id,
  placeholder,
  inputType,
  autoComplete,
  options,
  className,
  readOnly,
  trailing,
}: FormControllerProps<T>) {
  const generatedId = useId();
  const fieldId = id || `${generatedId}-${String(name)}`;
  const descriptionId = `${fieldId}-description`;
  const errorId = `${fieldId}-error`;

  return (
    <Controller
      name={name}
      control={control}
      render={({ field, fieldState }) => {
        const hasDescription = Boolean(description);
        const hasError = Boolean(
          fieldState.invalid && fieldState.error?.message
        );
        const ariaDescribedBy =
          [hasDescription && descriptionId, hasError && errorId]
            .filter(Boolean)
            .join(" ") || undefined;

        let input: React.ReactNode;
        switch (type) {
          case "title":
            input = (
              <input
                {...field}
                id={fieldId}
                aria-invalid={fieldState.invalid}
                aria-describedby={ariaDescribedBy}
                type="text"
                autoComplete={autoComplete}
                placeholder={placeholder}
                className={cn(
                  "w-full rounded-none border-0 border-b border-input bg-transparent px-0 py-1.5 font-heading text-title/[1.05] text-ink motion-ink placeholder:font-mono placeholder:text-lead placeholder:font-normal placeholder:text-ink-faint focus-visible:border-ring focus-visible:outline-hidden aria-invalid:border-destructive",
                  className
                )}
              />
            );
            break;
          case "select":
            if (options) {
              input = (
                <Select
                  value={field.value}
                  onValueChange={field.onChange}
                  items={options.map((option) => ({
                    value: option,
                    label: option,
                  }))}
                >
                  <SelectTrigger
                    id={fieldId}
                    aria-invalid={fieldState.invalid}
                    aria-describedby={ariaDescribedBy}
                    className={className}
                  >
                    <SelectValue placeholder={placeholder} />
                  </SelectTrigger>
                  <SelectContent>
                    {options.map((option) => (
                      <SelectItem key={option} value={option}>
                        {option}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              );
            } else {
              input = null;
            }
            break;
          default:
            input = trailing ? (
              <InputGroup>
                <InputGroupInput
                  {...field}
                  id={fieldId}
                  type={inputType}
                  autoComplete={autoComplete}
                  placeholder={placeholder}
                  readOnly={readOnly}
                  aria-invalid={fieldState.invalid}
                  aria-describedby={ariaDescribedBy}
                />
                {trailing}
              </InputGroup>
            ) : (
              <Input
                {...field}
                id={fieldId}
                type={inputType}
                autoComplete={autoComplete}
                placeholder={placeholder}
                readOnly={readOnly}
                aria-invalid={fieldState.invalid}
                aria-describedby={ariaDescribedBy}
              />
            );
        }

        return (
          <Field data-invalid={fieldState.invalid}>
            <FieldLabel htmlFor={fieldId}>{label}</FieldLabel>
            {hasDescription && (
              <FieldDescription id={descriptionId}>
                {description}
              </FieldDescription>
            )}
            {input}
            {hasError && (
              <FieldError id={errorId} errors={[fieldState.error]} />
            )}
          </Field>
        );
      }}
    />
  );
}
