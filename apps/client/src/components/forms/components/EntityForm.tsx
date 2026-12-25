"use client";

import "@workspace/ui/styles/doc-prose.css";
import {
  fieldKindResolver,
  unwrapStatuses,
} from "@/components/forms/components/field-resolver";
import {
  dropFormDraft,
  formDraft,
  keepFormDraft,
} from "@/components/forms/components/form-drafts";
import { FormFoot, FormRow } from "@/components/forms/components/FormLayout";
import { fieldKind } from "@/fields";
import type { FieldConfig, FieldKind, FieldKindName } from "@/fields/types";
import { useShellPolicy } from "@/lib/policies/provider";
import type { ActionError, Status } from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";
import type { BlockEditorProps } from "@workspace/ui/components/block-editor";
import { Button } from "@workspace/ui/components/button";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@workspace/ui/components/field";
import {
  FormController,
  type FormControllerProps,
} from "@workspace/ui/components/forms/form-controller";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { Spinner } from "@workspace/ui/components/spinner";
import { useHydrated } from "@workspace/ui/hooks/use-hydrated";
import { LABEL } from "@workspace/ui/lib/shell";
import { cn } from "@workspace/ui/lib/utils";
import { ChevronRight } from "@backshelf/icons";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import {
  Suspense,
  use,
  useEffect,
  useEffectEvent,
  useState,
  type ComponentType,
  type ReactNode,
  type RefCallback,
} from "react";
import {
  Controller,
  type DefaultValues,
  type FieldValues,
  type Path,
  useForm,
  type UseFormReturn,
  useWatch,
} from "react-hook-form";
import { toast } from "sonner";

const BlockNoteEditor: ComponentType<BlockEditorProps> = dynamic(
  () =>
    import("@workspace/ui/components/block-editor").then(
      (next) => next.BlockEditor
    ),
  { ssr: false }
);

function ClientBlockEditor(props: BlockEditorProps) {
  const hydrated = useHydrated();
  if (!hydrated) {
    return <div className="min-h-6" />;
  }

  return <BlockNoteEditor {...props} />;
}

/**
 * One row of a create form. A plain field renders through `FormController`;
 * `blocknote` lazy-loads the rich editor on the client only where an entity
 * form needs it; `field-kind` renders one of the field kinds' own draft input,
 * validated by its own `parse`; `pair` puts two short fields on one row;
 * `when` shows, checks and submits a field only while another's raw value
 * passes its test; `disclosure` folds the fields few people fill;
 * `custom` hands the form to the caller for anything else (a field array),
 * with an optional `validate` the resolver runs on the field's own raw value.
 */
export type FieldSpec<T extends FieldValues> =
  | ({ kind?: "field"; name: Path<T> } & Omit<
      FormControllerProps<T>,
      "name" | "control"
    >)
  | {
      kind?: "field";
      name: Path<T>;
      type: "blocknote";
      label: string;
      description?: ReactNode;
      id?: string;
      placeholder?: string;
      blocknotePlaceholder?: string;
      className?: string;
    }
  | {
      kind: "field-kind";
      name: Path<T>;
      field: FieldKindName;
      config?: FieldConfig;
      label: string;
      hint?: string;
      required?: boolean;
      statuses?: Promise<Status[] | ActionError>;
    }
  | { kind: "pair"; fields: FieldSpec<T>[] }
  | {
      kind: "disclosure";
      key: string;
      label: string;
      fields: FieldSpec<T>[];
    }
  | {
      kind: "when";
      /** The field whose raw value decides. */
      name: Path<T>;
      test: (raw: unknown) => boolean;
      field: FieldSpec<T>;
    }
  | {
      kind: "custom";
      key: string;
      render: (form: UseFormReturn<T>) => ReactNode;
      /** Errors keyed by the field path relative to the form (`"links.0.url"`). */
      validate?: (value: unknown) => Record<string, string>;
    };

/**
 * The create-form skeleton every entity form shares: a resolved form, and a
 * submit that calls the action, toasts the outcome, and then does what the
 * shell policy's `afterCreate` says: opens the created record's page
 * (`createdHref`), goes back to where the form was opened from, or empties
 * the form for the next one with focus on its first field. Either of the last
 * two toasts a link to the record. `fields` resolves through each
 * `field-kind` spec's own kind (`fieldKindResolver`), so the submit handler
 * receives values already parsed to their kind's type rather than the raw
 * strings the form holds.
 */
export function useEntityForm<
  TRaw extends FieldValues,
  TOut extends FieldValues,
  R,
>(props: {
  fields: FieldSpec<TRaw>[];
  defaultValues: DefaultValues<TRaw>;
  submit: (data: TOut) => Promise<R | ActionError>;
  /** The success toast, from the created record. */
  created: (result: R) => string;
  /** The created record's own page. */
  createdHref: (result: R) => string;
  /**
   * How "stay where I was" leaves a form mounted in place, such as closing
   * the dialog it sits in. Without it the form is its own route, and staying
   * goes back to the page it was opened from.
   */
  onStay?: () => void;
  /** Runs after a successful creation (for example refreshing shell chrome). */
  onCreated?: (result: R) => void;
  /**
   * What names this form among the others, so leaving it half filled keeps
   * what it held for when it is opened again. Without it nothing is kept.
   */
  draftKey?: string;
  /** Starts from `defaultValues` even where a draft was kept. */
  ignoreDraft?: boolean;
}): {
  form: UseFormReturn<TRaw, unknown, TOut>;
  onSubmit: (data: TOut) => Promise<void>;
  /** Empties the form and forgets its draft. */
  discardDraft: () => void;
  /** Whether the form opened on a kept draft it still holds. */
  restored: boolean;
} {
  const {
    fields,
    defaultValues,
    submit,
    created,
    createdHref,
    onStay,
    onCreated,
    draftKey,
    ignoreDraft = false,
  } = props;
  const router = useRouter();
  const { afterCreate } = useShellPolicy();
  // Read once, on mount. A full page load has no drafts, on the server or in
  // the browser, so this never disagrees with the server's markup.
  const [kept] = useState(() =>
    draftKey === undefined || ignoreDraft ? undefined : formDraft(draftKey)
  );
  const [restored, setRestored] = useState(kept !== undefined);
  const form = useForm<TRaw, unknown, TOut>({
    resolver: fieldKindResolver(fields),
    mode: "onTouched",
    defaultValues: (kept as DefaultValues<TRaw> | undefined) ?? defaultValues,
  });

  const keepDraft = useEffectEvent((key: string, values: FieldValues) =>
    keepFormDraft(key, values, defaultValues as FieldValues)
  );
  useEffect(() => {
    if (draftKey === undefined) return;
    return form.subscribe({
      formState: { values: true },
      callback: ({ values }) => keepDraft(draftKey, values),
    });
  }, [draftKey, form]);
  const discardDraft = () => {
    form.reset(defaultValues as TRaw);
    if (draftKey !== undefined) dropFormDraft(draftKey);
    setRestored(false);
  };

  // An emptied form starts again on its first field. `reset` drops the field
  // refs `setFocus` reaches for, so the focus waits for the render after it.
  const [emptied, setEmptied] = useState(0);
  const focusFirstField = useEffectEvent(() => {
    // On a phone, opening the form should not throw the keyboard over it.
    if (emptied === 0 && window.matchMedia("(pointer: coarse)").matches) return;
    const first = firstFieldName(fields);
    if (first) form.setFocus(first);
  });
  useEffect(() => {
    focusFirstField();
  }, [emptied]);

  const onSubmit = async (data: TOut) => {
    const result = await submit(data);
    if (result && typeof result === "object" && isActionError(result)) {
      toast.error((result as ActionError).error);
      return;
    }
    if (draftKey !== undefined) dropFormDraft(draftKey);
    setRestored(false);
    const record = result as R;
    const href = createdHref(record);

    if (afterCreate === "open") {
      toast.success(created(record));
      router.push(href);
      onCreated?.(record);
      return;
    }

    toast.success(created(record), {
      action: { label: "Open", onClick: () => router.push(href) },
    });
    if (afterCreate === "stay") {
      if (onStay) onStay();
      else router.back();
      onCreated?.(record);
      return;
    }
    form.reset(defaultValues);
    setEmptied((count) => count + 1);
    onCreated?.(record);
  };

  return { form, onSubmit, discardDraft, restored };
}

/** The first field a form's specs render, the one a fresh form starts on. */
function firstFieldName<T extends FieldValues>(
  fields: FieldSpec<T>[]
): Path<T> | undefined {
  for (const spec of fields) {
    switch (spec.kind) {
      case "pair":
      case "disclosure": {
        const name = firstFieldName(spec.fields);
        if (name) return name;
        break;
      }
      case "custom":
      case "when":
        break;
      default:
        return spec.name;
    }
  }
  return undefined;
}

function FieldSpecRow<T extends FieldValues>({
  spec,
  form,
}: {
  spec: FieldSpec<T>;
  form: UseFormReturn<T>;
}) {
  switch (spec.kind) {
    case "field-kind":
      return <FieldKindRow spec={spec} form={form} />;
    case "pair":
      return (
        <>
          {spec.fields.map((field) => (
            <FieldSpecRow key={specKey(field)} spec={field} form={form} />
          ))}
        </>
      );
    case "disclosure":
      return <FormDisclosure spec={spec} form={form} />;
    case "when":
      return <WhenRow spec={spec} form={form} />;
    case "custom":
      return <>{spec.render(form)}</>;
    default:
      if (spec.type === "blocknote") {
        return <BlockNoteFieldRow spec={spec} form={form} />;
      }
      return <FormController control={form.control} {...spec} />;
  }
}

function WhenRow<T extends FieldValues>({
  spec,
  form,
}: {
  spec: Extract<FieldSpec<T>, { kind: "when" }>;
  form: UseFormReturn<T>;
}) {
  const raw = useWatch({ control: form.control, name: spec.name });
  return spec.test(raw) ? <FieldSpecRow spec={spec.field} form={form} /> : null;
}

/**
 * A block editor that follows the form. The editor reads its value once, when
 * it mounts, so a value it did not write itself (a kept draft put back, or the
 * form emptied) mounts a fresh one.
 */
function ResettableBlockEditor({
  value,
  onChange,
  placeholder,
  ariaLabel,
}: {
  value: string;
  onChange: (json: string) => void;
  placeholder?: string;
  ariaLabel: string;
}) {
  const [held, setHeld] = useState({ value, mount: 0 });
  if (held.value !== value) setHeld({ value, mount: held.mount + 1 });

  return (
    <ClientBlockEditor
      key={held.mount}
      value={value}
      onChange={(json: string) => {
        setHeld((was) => ({ ...was, value: json }));
        onChange(json);
      }}
      placeholder={placeholder}
      ariaLabel={ariaLabel}
    />
  );
}

function BlockNoteFieldRow<T extends FieldValues>({
  spec,
  form,
}: {
  spec: Extract<FieldSpec<T>, { type: "blocknote" }>;
  form: UseFormReturn<T>;
}) {
  const {
    name,
    label,
    description,
    id,
    placeholder,
    blocknotePlaceholder,
    className,
  } = spec;
  const fieldId = id || (name as string);

  return (
    <Controller
      name={name}
      control={form.control}
      render={({ field, fieldState }) => (
        <Field data-invalid={fieldState.invalid}>
          <FieldLabel htmlFor={fieldId}>{label}</FieldLabel>
          {description && <FieldDescription>{description}</FieldDescription>}
          <div
            className={cn(
              "doc rounded-md border border-input bg-input/20 px-3 py-2 motion-ink focus-within:border-ring focus-within:focus-ring aria-invalid:border-destructive dark:bg-input/30",
              className
            )}
          >
            <ResettableBlockEditor
              value={field.value || ""}
              onChange={field.onChange}
              placeholder={blocknotePlaceholder || placeholder}
              ariaLabel={label}
            />
          </div>
          {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
        </Field>
      )}
    />
  );
}

function specKey<T extends FieldValues>(spec: FieldSpec<T>): string {
  switch (spec.kind) {
    case "pair":
      return spec.fields.map(specKey).join("+");
    case "disclosure":
    case "custom":
      return spec.key;
    case "when":
      return specKey(spec.field);
    default:
      return String(spec.name);
  }
}

export function disclosureHasError<T extends FieldValues>(
  fields: FieldSpec<T>[],
  errors: Record<string, unknown>
): boolean {
  return fields.some((spec) => {
    if (spec.kind === "pair" || spec.kind === "disclosure") {
      return disclosureHasError(spec.fields, errors);
    }
    if (spec.kind === "when") return disclosureHasError([spec.field], errors);
    if (spec.kind === "custom") {
      return (
        errors[spec.key] != null ||
        Object.keys(errors).some((key) => key.startsWith(`${spec.key}.`))
      );
    }
    return errors[spec.name as string] != null;
  });
}

function FormDisclosure<T extends FieldValues>({
  spec,
  form,
}: {
  spec: Extract<FieldSpec<T>, { kind: "disclosure" }>;
  form: UseFormReturn<T>;
}) {
  const [open, setOpen] = useState(false);
  const hasError = disclosureHasError(
    spec.fields,
    form.formState.errors as Record<string, unknown>
  );
  const shown = open || hasError;

  return (
    <div className="border-t border-rule">
      <button
        type="button"
        onClick={() => setOpen((was) => !was)}
        aria-expanded={shown}
        className={cn(
          LABEL,
          "flex min-h-11 w-full items-center justify-between py-3 text-left text-ink-soft hover:text-ink"
        )}
      >
        <span>{spec.label}</span>
        <ChevronRight
          aria-hidden
          className={cn(
            "size-3.5 shrink-0 text-ink-faint motion-move",
            shown && "rotate-90"
          )}
        />
      </button>
      <div className={cn(!shown && "hidden")}>
        {spec.fields.map((child) => (
          <FormRow
            key={specKey(child)}
            pair={child.kind === "pair"}
            className="first:border-t first:border-rule"
          >
            <FieldSpecRow spec={child} form={form} />
          </FormRow>
        ))}
      </div>
    </div>
  );
}

/**
 * A `field-kind` row: the same `Field` wrapper `FormController` renders,
 * with the kind's own `DraftInput` in place of a `FormController` type. The
 * input carries `id`, `invalid`, `aria-describedby` (the hint and the error)
 * and `aria-labelledby` (the label) so both attach to it the way
 * `FormController` never has — `aria-labelledby` is what reaches a kind
 * like `status`, whose trigger isn't a `htmlFor`-labelable element.
 */
function FieldKindRow<T extends FieldValues>({
  spec,
  form,
}: {
  spec: Extract<FieldSpec<T>, { kind: "field-kind" }>;
  form: UseFormReturn<T>;
}) {
  const { name, field, config, label, hint, required, statuses } = spec;
  const id = name as string;
  const labelId = `${id}-label`;
  const descriptionId = hint ? `${id}-description` : undefined;
  const errorId = `${id}-error`;
  const kind = fieldKind(field);

  return (
    <Controller
      name={name}
      control={form.control}
      render={({ field: controllerField, fieldState }) => {
        const describedBy =
          [descriptionId, fieldState.invalid ? errorId : undefined]
            .filter(Boolean)
            .join(" ") || undefined;

        return (
          <Field data-invalid={fieldState.invalid}>
            <FieldLabel id={labelId} htmlFor={id}>
              {label}
            </FieldLabel>
            {hint && (
              <FieldDescription id={descriptionId}>{hint}</FieldDescription>
            )}
            <Suspense fallback={<Skeleton className="h-7 w-full" />}>
              <FieldKindInput
                kind={kind}
                id={id}
                raw={
                  typeof controllerField.value === "string"
                    ? controllerField.value
                    : ""
                }
                onChange={controllerField.onChange}
                onBlur={controllerField.onBlur}
                ref={controllerField.ref}
                invalid={fieldState.invalid}
                describedBy={describedBy}
                labelledBy={labelId}
                config={config}
                required={required}
                statuses={statuses}
              />
            </Suspense>
            {fieldState.invalid && (
              <FieldError id={errorId} errors={[fieldState.error]} />
            )}
          </Field>
        );
      }}
    />
  );
}

/**
 * The kind's `DraftInput` alone, isolated so a pending `statuses` promise
 * suspends only this input under its own `Suspense` above, not the rest of
 * the form.
 */
function FieldKindInput({
  kind,
  id,
  raw,
  onChange,
  onBlur,
  ref,
  invalid,
  describedBy,
  labelledBy,
  config,
  required,
  statuses,
}: {
  kind: FieldKind;
  id: string;
  raw: string;
  onChange: (raw: string) => void;
  onBlur?: () => void;
  ref?: RefCallback<HTMLElement>;
  invalid: boolean;
  describedBy?: string;
  labelledBy?: string;
  config?: FieldConfig;
  required?: boolean;
  statuses?: Promise<Status[] | ActionError>;
}) {
  const resolvedStatuses = statuses
    ? unwrapStatuses(use(statuses))
    : config?.statuses;
  const DraftInput = kind.DraftInput;

  return (
    <DraftInput
      id={id}
      raw={raw}
      config={{ ...config, required, statuses: resolvedStatuses }}
      onChange={onChange}
      onBlur={onBlur}
      ref={ref}
      invalid={invalid}
      aria-describedby={describedBy}
      aria-labelledby={labelledBy}
    />
  );
}

/**
 * A create form: one `FormRow` per spec, then the foot with Cancel and the
 * submit button, which shows a spinner and disables while submitting.
 */
export function EntityForm<
  TRaw extends FieldValues,
  TOut extends FieldValues = TRaw,
>({
  id,
  form,
  onSubmit,
  fields,
  submitLabel,
  busyLabel,
  onCancel,
  discardDraft,
  restored = false,
}: {
  id: string;
  form: UseFormReturn<TRaw, unknown, TOut>;
  onSubmit: (data: TOut) => Promise<void>;
  fields: FieldSpec<TRaw>[];
  submitLabel: string;
  busyLabel: string;
  onCancel?: () => void;
  /** From `useEntityForm`: Cancel is a decision, so it keeps no draft. */
  discardDraft?: () => void;
  /** From `useEntityForm`: says the form was left like this. */
  restored?: boolean;
}) {
  const router = useRouter();
  const isSubmitting = form.formState.isSubmitting;

  return (
    <form
      onSubmit={form.handleSubmit(onSubmit)}
      // The browser's own constraint validation (an `inputType="url"`
      // field, say) blocks the submit event before it ever reaches
      // react-hook-form, silently defeating a field-kind's or a custom
      // spec's own error message.
      noValidate
      id={id}
      className="flex flex-col"
    >
      {restored && (
        <p
          role="status"
          className="flex flex-wrap items-center gap-x-3 gap-y-1 text-small text-ink-soft"
        >
          This is what you had when you left.
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={discardDraft}
          >
            Start again
          </Button>
        </p>
      )}
      {fields.map((spec) =>
        spec.kind === "disclosure" ? (
          <FormDisclosure
            key={specKey(spec)}
            spec={spec}
            form={form as unknown as UseFormReturn<TRaw>}
          />
        ) : (
          <FormRow key={specKey(spec)} pair={spec.kind === "pair"}>
            {/* `FieldSpecRow` only reads raw field values and `form.control`;
                it never calls `handleSubmit`, so the parsed-output generic a
                field-kind resolver adds here does not concern it. */}
            <FieldSpecRow
              spec={spec}
              form={form as unknown as UseFormReturn<TRaw>}
            />
          </FormRow>
        )
      )}
      <FormFoot>
        <Button
          type="button"
          variant="ghost"
          onClick={() => {
            discardDraft?.();
            if (onCancel) onCancel();
            else router.back();
          }}
          disabled={isSubmitting}
        >
          Cancel
        </Button>
        <Button type="submit" form={id} disabled={isSubmitting}>
          {isSubmitting && <Spinner />}
          {isSubmitting ? busyLabel : submitLabel}
        </Button>
      </FormFoot>
    </form>
  );
}
