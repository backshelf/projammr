"use client";

import { fieldKind } from "@/fields";
import { FloatingFieldError } from "@/fields/input";
import type { FieldKind } from "@/fields/types";
import { Plus } from "@backshelf/icons";
import { Button } from "@workspace/ui/components/button";
import { Spinner } from "@workspace/ui/components/spinner";
import { TableCell } from "@workspace/ui/components/table";
import { FADE, LEAVE } from "@workspace/ui/lib/motion";
import { LABEL } from "@workspace/ui/lib/shell";
import { cn } from "@workspace/ui/lib/utils";
import {
  type KeyboardEvent,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";

import { MotionTableRow } from "./motion-row";
import { GRID_PINNED_CELL } from "./pinned-cell";
import {
  type CoercedDraft,
  type DraftValues,
  type NewRowFieldConfig,
  validateDraft,
} from "./new-row";

/** The first control a draft input renders, whichever kind it belongs to. */
const FIRST_CONTROL = 'input, button, [role="combobox"], [tabindex="0"]';

export type NewRowConfig = {
  /** Draft input columns, keyed by column id. */
  fields: Record<string, NewRowFieldConfig>;
  /**
   * Persist a new row. Receives the parsed draft keyed by column id; a status
   * field arrives as a numeric id and a blank optional field as null. Returns
   * whether creation succeeded so the row can clear itself.
   */
  onCreate: (draft: CoercedDraft) => Promise<boolean>;
  /**
   * Raw drafts, keyed by column id, that a draft row starts with: shown and
   * editable, and sent unless the user clears them. The unlocked sibling of a
   * group seed, which still wins for its own field.
   */
  defaults?: DraftValues;
  /** Noun for the create button's accessible name ("Create track"). */
  entityLabel?: string;
  /**
   * Maps an active grouping (the `group` query param) and one group's key to
   * the draft field it seeds and the coerced value to lock it at, so a "+ Add"
   * under that group's header creates a row already in the group. Return `null`
   * for groupings that can't seed a create (e.g. a many-to-many label group).
   */
  groupSeed?: (
    groupParam: string,
    groupKey: string
  ) => { field: string; value: string | number | boolean } | null;
};

const FIELD_LABELS: Record<string, string> = {
  title: "Title",
  name: "Name",
  artists: "Artists",
  status: "Status",
  priority: "Priority",
  releaseDate: "Release date",
  daw: "DAW",
  dawName: "DAW",
  trackNumber: "Track #",
  bpm: "BPM",
  key: "Key",
  explicit: "Explicit",
};

function draftFieldLabel(id: string, config: NewRowFieldConfig): string {
  if (config.label) return config.label;
  if (FIELD_LABELS[id]) return FIELD_LABELS[id]!;
  if (config.placeholder)
    return config.placeholder.replace(/\.\.\.$/, "").trim();
  return id
    .replace(/^cf_/, "Field ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/^./, (c) => c.toUpperCase());
}

/**
 * One draft input: its kind's `DraftInput`, the wrapper that owns what every
 * kind shares (the row's keys, being disabled, first-field focus) and the
 * field's error. A disabled field is inert, so a picker that is not a native
 * control is shut too.
 */
function DraftField({
  kind,
  config,
  label,
  raw,
  error,
  disabled,
  autoFocus,
  focusRequest,
  onChange,
  onKeyDown,
}: {
  kind: FieldKind;
  config: NewRowFieldConfig;
  label?: string;
  raw: string;
  error?: string;
  disabled: boolean;
  autoFocus: boolean;
  /** Takes focus again each time this counts up; 0 has asked for nothing yet. */
  focusRequest: number;
  onChange: (raw: string) => void;
  onKeyDown: (e: KeyboardEvent<HTMLElement>) => void;
}) {
  const { DraftInput } = kind;
  const id = useId();
  const labelId = label ? `${id}-label` : undefined;
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (autoFocus)
      ref.current?.querySelector<HTMLElement>(FIRST_CONTROL)?.focus();
  }, [autoFocus]);

  useEffect(() => {
    if (focusRequest > 0)
      ref.current?.querySelector<HTMLElement>(FIRST_CONTROL)?.focus();
  }, [focusRequest]);

  if (label && kind.entry === "toggle") {
    return (
      <div className="relative">
        <div
          ref={ref}
          inert={disabled}
          className={cn("flex items-center gap-2.5", disabled && "opacity-50")}
          onKeyDown={onKeyDown}
        >
          <DraftInput
            id={id}
            raw={raw}
            config={config}
            onChange={onChange}
            invalid={error !== undefined}
            aria-labelledby={labelId}
          />
          <label
            id={labelId}
            htmlFor={id}
            className="cursor-pointer text-small text-ink"
          >
            {label}
          </label>
        </div>
        {error && <FloatingFieldError message={error} />}
      </div>
    );
  }

  return (
    <div
      className={cn("relative flex", label ? "flex-col gap-1" : "items-center")}
    >
      {label && (
        <label id={labelId} htmlFor={id} className={cn(LABEL, "text-ink-soft")}>
          {label}
          {config.required ? " *" : ""}
        </label>
      )}
      <div
        ref={ref}
        inert={disabled}
        className={cn("w-full", disabled && "opacity-50")}
        onKeyDown={onKeyDown}
      >
        <DraftInput
          id={id}
          raw={raw}
          config={config}
          onChange={onChange}
          invalid={error !== undefined}
          aria-labelledby={labelId}
        />
      </div>
      {error && <FloatingFieldError message={error} />}
    </div>
  );
}

/**
 * The bottom row for creating an entity inline. Renders an
 * editor in each column named by `config.fields` and an empty cell elsewhere,
 * with the create button beside the last field input. Enter in any field
 * submits; a field that fails its kind's parse is marked and says why.
 */
type DraftFormOptions = {
  config: NewRowConfig;
  columnIds: string[];
  initialValues?: CoercedDraft;
  lockedFields?: readonly string[];
  /**
   * Set on a form that closes once its row exists, which holds its fields until
   * then. Without it the form stays open for the next row: it clears and takes
   * focus as soon as one is submitted, so a title typed while the last one
   * saves lands in the field instead of running the page's hotkeys.
   */
  onCreated?: () => void;
  onCancel?: () => void;
  autoFocus?: boolean;
};

function useDraftForm({
  config,
  columnIds,
  initialValues = {},
  lockedFields = [],
  onCreated,
  onCancel,
  autoFocus = false,
}: DraftFormOptions) {
  const [draft, setDraft] = useState<DraftValues>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [savesInFlight, setSavesInFlight] = useState(0);
  const isSaving = savesInFlight > 0;
  const [focusRequest, setFocusRequest] = useState(0);
  // Rows submitted in a run are created one after another, in the order typed.
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  // The draft as it stands when a save fails, `null` once the form has gone.
  const heldDraftRef = useRef<DraftValues | null>(draft);
  useEffect(() => {
    heldDraftRef.current = draft;
    return () => {
      heldDraftRef.current = null;
    };
  }, [draft]);
  const locked = useMemo(() => new Set(lockedFields), [lockedFields]);
  // What each field holds: the row's defaults until the user types over them.
  const shownDraft = useMemo(
    () => ({ ...config.defaults, ...draft }),
    [config.defaults, draft]
  );

  const setField = useCallback(
    (id: string, value: string) => {
      if (locked.has(id)) return;
      setDraft((prev) => ({ ...prev, [id]: value }));
      setErrors((prev) =>
        Object.fromEntries(Object.entries(prev).filter(([key]) => key !== id))
      );
    },
    [locked]
  );

  // A draft sends what it shows: a field whose column is hidden is left out of
  // the create, unless a group header seeded it. A hidden checkbox would
  // otherwise write an unticked box the user never saw.
  const shownFields = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(config.fields).filter(
          ([id]) => columnIds.includes(id) || initialValues[id] !== undefined
        )
      ),
    [config.fields, columnIds, initialValues]
  );

  const staysOpen = onCreated === undefined;

  const createNextRef = useRef<
    ((value: CoercedDraft, typed: DraftValues) => void) | null
  >(null);
  const createNext = useCallback(
    (value: CoercedDraft, typed: DraftValues) => {
      setSavesInFlight((count) => count + 1);
      queueRef.current = queueRef.current.then(async () => {
        const ok = await config.onCreate(value).catch(() => false);
        setSavesInFlight((count) => count - 1);
        if (ok) return;
        // The typed values come back unless something else is there by now.
        const held = heldDraftRef.current;
        if (held && Object.values(held).every((raw) => raw === "")) {
          setDraft(typed);
          return;
        }
        const name = Object.values(typed).find((raw) => raw !== "");
        toast.error(name ? `"${name}" wasn't created` : "Row wasn't created", {
          action: {
            label: "Try again",
            onClick: () => createNextRef.current?.(value, typed),
          },
        });
      });
    },
    [config]
  );
  useEffect(() => {
    createNextRef.current = createNext;
  }, [createNext]);

  const submit = useCallback(async () => {
    // A second Enter on the cleared form is the last row's, not an empty one's.
    if (isSaving && (!staysOpen || Object.keys(draft).length === 0)) return;
    const result = validateDraft(
      shownFields,
      shownDraft,
      initialValues,
      lockedFields
    );
    if (!result.ok) {
      setErrors(
        Object.fromEntries(result.errors.map((e) => [e.field, e.error]))
      );
      toast.error(
        result.errors.length === 1
          ? "Fix the highlighted field"
          : "Fix the highlighted fields"
      );
      return;
    }

    if (staysOpen) {
      setDraft({});
      setErrors({});
      setFocusRequest((count) => count + 1);
      createNext(result.value, draft);
      return;
    }

    setSavesInFlight(1);
    try {
      if (await config.onCreate(result.value)) {
        setDraft({});
        setErrors({});
        onCreated();
      }
    } finally {
      setSavesInFlight(0);
    }
  }, [
    config,
    draft,
    shownFields,
    shownDraft,
    initialValues,
    lockedFields,
    isSaving,
    staysOpen,
    createNext,
    onCreated,
  ]);

  const onKeyDown = useCallback(
    (e: KeyboardEvent<HTMLElement>) => {
      // A popup is portaled out of its field, but React still bubbles its keys
      // through it; they belong to the popup.
      if (!(e.target instanceof Node) || !e.currentTarget.contains(e.target)) {
        return;
      }
      // The draft row sits inside the element holding the grid's own key
      // handler, which reads a key on anything but a text box as a gesture on
      // the focused cell. A picker's trigger is a button, so Enter on the
      // priority or status field would open an editor on some unrelated cell
      // behind the row. Every key the row's own controls see is the row's.
      e.stopPropagation();
      // Enter on a picker's trigger opens it, so only a text box submits.
      if (
        e.key === "Enter" &&
        !e.shiftKey &&
        e.target instanceof HTMLInputElement
      ) {
        e.preventDefault();
        void submit();
      } else if (e.key === "Escape" && onCancel) {
        e.preventDefault();
        onCancel();
      }
    },
    [submit, onCancel]
  );

  const fieldColumns = useMemo(
    () => columnIds.filter((id) => config.fields[id]),
    [columnIds, config.fields]
  );

  const lastFieldColumn = fieldColumns[fieldColumns.length - 1];

  const firstFieldColumn = fieldColumns.find((id) => !locked.has(id));

  const renderField = (id: string, { labeled = false } = {}) => {
    const isLocked = locked.has(id);
    const seeded = initialValues[id];
    const fieldConfig = config.fields[id]!;
    return (
      <DraftField
        kind={fieldKind(fieldConfig.type)}
        config={fieldConfig}
        label={labeled ? draftFieldLabel(id, fieldConfig) : undefined}
        raw={
          isLocked
            ? seeded != null
              ? String(seeded)
              : ""
            : (shownDraft[id] ?? "")
        }
        error={errors[id]}
        disabled={isLocked || (isSaving && !staysOpen)}
        autoFocus={autoFocus && id === firstFieldColumn}
        focusRequest={id === firstFieldColumn ? focusRequest : 0}
        onChange={(value) => setField(id, value)}
        onKeyDown={onKeyDown}
      />
    );
  };

  return {
    fieldColumns,
    lastFieldColumn,
    errors,
    isSaving,
    submit,
    renderField,
  };
}

/**
 * The bottom row for creating an entity inline. Renders an
 * editor in each column named by `config.fields` and an empty cell elsewhere,
 * with the create button beside the last field input. Enter in any field
 * submits; a field that fails its kind's parse is marked and says why.
 */
export function DraftRow({
  pinnedColumnId,
  ...formOptions
}: DraftFormOptions & { pinnedColumnId?: string }) {
  const { config, columnIds } = formOptions;
  const { lastFieldColumn, errors, isSaving, submit, renderField } =
    useDraftForm(formOptions);

  return (
    // A row is a rectangle of text, so it travels by position alone: the rows
    // it pushes down move with it, and nothing is scaled on the way.
    <MotionTableRow
      layout="position"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1, transition: FADE.quick }}
      exit={{ opacity: 0, transition: LEAVE.quick }}
    >
      {columnIds.map((id) =>
        config.fields[id] ? (
          <TableCell
            key={id}
            className={cn(
              "overflow-visible",
              errors[id] && "relative z-20",
              id === pinnedColumnId && GRID_PINNED_CELL
            )}
          >
            <div className="flex items-center gap-1">
              <span className="min-w-0 flex-1">{renderField(id)}</span>
              {id === lastFieldColumn && (
                <Button
                  size="icon-sm"
                  disabled={isSaving}
                  onClick={submit}
                  aria-label={
                    config.entityLabel
                      ? `Create ${config.entityLabel}`
                      : "Create row"
                  }
                  className="shrink-0"
                >
                  {isSaving ? <Spinner /> : <Plus size={14} />}
                </Button>
              )}
            </div>
          </TableCell>
        ) : (
          <TableCell
            key={id}
            className={id === pinnedColumnId ? GRID_PINNED_CELL : undefined}
          />
        )
      )}
    </MotionTableRow>
  );
}

/**
 * Phone-tier inline creation card: shares `useDraftForm` validation and state
 * with `DraftRow`, stacked vertically for narrow touch screens.
 */
export function DraftCardForm(formOptions: DraftFormOptions) {
  const { config, onCancel } = formOptions;
  const { fieldColumns, isSaving, submit, renderField } =
    useDraftForm(formOptions);

  return (
    <div className="mt-2 flex flex-col gap-3 rounded-md border border-rule bg-paper p-3">
      {fieldColumns.map((id) => (
        <div key={id} className="min-w-0">
          {renderField(id, { labeled: true })}
        </div>
      ))}
      <div className="flex items-center justify-end gap-2">
        {onCancel && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="coarse:min-h-11"
            disabled={isSaving}
            onClick={onCancel}
          >
            Cancel
          </Button>
        )}
        <Button
          type="button"
          size="sm"
          className="coarse:min-h-11"
          disabled={isSaving}
          onClick={submit}
          aria-label={
            config.entityLabel ? `Create ${config.entityLabel}` : "Create row"
          }
        >
          {isSaving ? (
            <Spinner />
          ) : config.entityLabel ? (
            `Create ${config.entityLabel}`
          ) : (
            "Create"
          )}
        </Button>
      </div>
    </div>
  );
}
